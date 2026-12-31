from infer import infer,window,cv,np
import mediapipe as mp,itertools,json,math,sys,time
def iou(a,b):
    l,t,r,z=a['bounds'];u,v,w,h=b['bounds']
    ar=max(0,min(r,w)-max(l,u))*max(0,min(z,h)-max(t,v))
    return ar/((r-l)*(z-t)+(w-u)*(h-v)-ar+1e-10)
def center(d):
    a,b,c,e=d['bounds']
    return [(a+c)/2,(b+e)/2]
def detect(img,net,consensus=False):
    h0,w0=img.shape[:2]
    # Close crops often exclude the wrist. Padding is only for the landmark model.
    tips=[4,8,12,16,20]
    # Reject false positives on skin/background by matching to distinct fingertips.
    def assign(pool):
        result=[]
        for i in tips:
            span=math.dist(pts[i-2],pts[i])
            target=.78*pts[i]+.22*pts[i-1]
            candidates=[d for d in pool if d['score']>=.45 and math.dist(center(d),pts[i])<=.95*span]
            if not candidates:return None
            best=min(candidates,key=lambda d:math.dist(center(d),target)/span-.16*d['score'])
            if any(iou(d,best)>.22 for d in result):return None
            result.append(best)
        return result
    pool=None
    base=None
    extra=[]
    for border in (0,.16,.35,None):
        source=img
        if border is None:
            # Dark polish can suppress hand landmarks. Use neutral nail interiors
            # only for the landmark pass. Keep segmentation and the upload intact.
            if pool is not None: break
            proposals=infer(img)
            plates=[np.int32(n['poly']) for n in proposals if n['score']>=.45]
            if len(plates)!=5: break
            mask=np.zeros((h0,w0),np.uint8)
            cv.fillPoly(mask,plates,255)
            # Suppress polish contrast only on this disposable detector input.
            source=cv.inpaint(img,cv.dilate(mask,np.ones((7,7),np.uint8)),7,cv.INPAINT_TELEA)
            border=.16
        pad=round(max(w0,h0)*border) if source is img else int(max(w0,h0)*border)
        view=cv.copyMakeBorder(source,pad,pad,pad,pad,cv.BORDER_REPLICATE)
        im=mp.Image(image_format=mp.ImageFormat.SRGB,data=cv.cvtColor(view,cv.COLOR_BGR2RGB))
        r=net.detect(im)
        if len(r.hand_landmarks)>1: raise ValueError('HAND_COUNT')
        if not r.hand_landmarks: continue
        pts=np.array([[p.x*im.width-pad,p.y*im.height-pad] for p in r.hand_landmarks[0]])
        if pool is None: pool=infer(img)
        base=assign(pool)
        if not base:
            if not extra: extra=infer(img,flip=True,margin=True)
            base=assign(pool+extra)
        if base: break
    # The neutral-colour pass may break without a hand or a complete match.
    # Report the detection failure rather than iterating a null result.
    if not base:raise ValueError('HAND_COUNT' if pool is None else 'NAIL_COUNT')
    x,y,w,h=window(img,base)
    zoom=infer(img[y:h,x:w],x,y)
    out={}
    for i,d in zip(tips,base):
        best=max(zoom,key=lambda j:iou(d,j)) if zoom else None
        if best and best['score']>=.45 and iou(d,best)>.5:d=best
        out[i//4]={**d,'axis':(pts[i]-pts[i-2]).tolist()}
    if consensus:
        from refine import refine
        proposals=[base, infer(img,flip=True,margin=True),
                   infer(img[y:h,x:w],x,y,flip=True,margin=True)]
        from edges import align
        return {k:align(img,refine(proposals,n,tip=True)) for k,n in out.items()}
    return out
def reference(img):
    allm=infer(img)
    right=sorted([n for n in allm if center(n)[0]<img.shape[1]/2 and n['score']>.6],key=lambda n:center(n)[1])
    left=sorted([n for n in allm if center(n)[0]>img.shape[1]/2 and n['score']>.6],key=lambda n:center(n)[0])
    if len(left)!=4 or len(right)!=4:raise ValueError('REFERENCE_COUNT')
    return {side+str(i+2):{**d,'axis':axis} for side,group,axis in [('L',left,[.38,1]),('R',right,[1,-.4])] for i,d in enumerate(group)}
vision=mp.tasks.vision
opts=vision.HandLandmarkerOptions(base_options=mp.tasks.BaseOptions(model_asset_path='hand_landmarker.task'),num_hands=2,min_hand_detection_confidence=.33,min_hand_presence_confidence=.35)
data={}
with vision.HandLandmarker.create_from_options(opts) as net:
    for name,path in json.load(sys.stdin).items():
        start=time.perf_counter()
        try:
            im=cv.imdecode(np.fromfile(path,dtype=np.uint8),cv.IMREAD_COLOR)
            data[name]=dict(nails=reference(im) if name=='ref' else detect(im,net,consensus=name=="input"),width=im.shape[1],height=im.shape[0])
        except Exception as e:data[name]=dict(error=str(e)[:100])
        data[name]['seconds']=round(time.perf_counter()-start,4)
print(json.dumps(data))

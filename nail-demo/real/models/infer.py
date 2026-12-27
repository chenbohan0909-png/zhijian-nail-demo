"""Offline numerical inference on entire input rasters. No landmarks, templates, labelled coordinates or person-specific heuristics."""
import cv2 as cv, numpy as np, onnxruntime as rt,json,time
rt.disable_telemetry_events()
so=rt.SessionOptions();so.intra_op_num_threads=4
net=rt.InferenceSession('nail-seg.onnx',sess_options=so,providers=['CPUExecutionProvider'])
N=net.get_inputs()[0].shape[-1]
def infer(im,ox=0,oy=0,flip=False,margin=False):
    h,w=im.shape[:2]
    if flip: im=im[:,::-1]
    ratio=N/max(w,h); dw,dh=round(w*ratio),round(h*ratio)
    u,v=(N-dw)//2,(N-dh)//2
    tensor=np.full((N,N,3),114,dtype=np.float32)
    tensor[v:v+dh,u:u+dw]=cv.resize(im,(dw,dh))[:,:,::-1]
    pred,protos=net.run(None,{'images':np.ascontiguousarray((tensor/255.).transpose(2,0,1)[None])})
    rows=pred[0].T
    rows=rows[rows[:,4]>.25]
    if not len(rows):return []
    b=rows[:,:4].copy();b[:,:2]-=b[:,2:]*.5
    keep=cv.dnn.NMSBoxes(b.tolist(),rows[:,4].tolist(),.25,.45)
    result=[]
    for i in keep:
        x,y,a,c=b[i]
        x1,y1=max(0,int((x-u)*w/dw)),max(0,int((y-v)*h/dh))
        x2,y2=min(w,int(np.ceil((x+a-u)*w/dw))),min(h,int(np.ceil((y+c-v)*h/dh)))
        if x1>=x2 or y1>=y2:continue
        prob=1/(1+np.exp(np.clip(-np.tensordot(rows[i,5:],protos[0],axes=1),-60,60)))
        H,W=prob.shape
        regs=np.zeros_like(prob)
        l,t,r,bot=max(0,int(x*W/N)),max(0,int(y*H/N)),int(np.ceil((x+a)*W/N)),int(np.ceil((y+c)*H/N))
        if margin:
            regs=prob
            pad=round(.1*max(x2-x1,y2-y1))
            x1,y1,x2,y2=max(0,x1-pad),max(0,y1-pad),min(w,x2+pad),min(h,y2+pad)
        else:regs[t:bot,l:r]=prob[t:bot,l:r]
        out=cv.resize(cv.resize(regs,(N,N))[v:v+dh,u:u+dw],(w,h))[y1:y2,x1:x2]
        binary=(out>.5).astype('uint8')
        components=cv.findContours(binary,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]
        if not len(components): continue
        contour=max(components,key=cv.contourArea)
        if cv.contourArea(contour)<max(8,.01*binary.size):continue
        pts=contour[:,0,:].astype(float)+[x1+.5,y1+.5]
        if flip:pts[:,0]=w-pts[:,0]
        pts+=[ox,oy]
        result.append(dict(score=float(rows[i,4]),bounds=[*pts.min(axis=0),*pts.max(axis=0)],poly=pts.tolist()))
    return result
def window(im,g):
    h,w=im.shape[:2]
    box=np.array([i['bounds'] for i in g])
    lo=box[:,:2].min(axis=0);hi=box[:,2:].max(axis=0);mid=(lo+hi)/2
    span=min(max(w,h),max((hi-lo).max()*1.4,max(w,h)*.33))
    dims=np.minimum([w,h],int(span)).astype(int)
    x,y=np.clip(np.round(mid-dims/2),0,[w,h]-dims).astype(int)
    return [int(x),int(y),int(x+dims[0]),int(y+dims[1])]
if __name__=='__main__':
    data=[]
    for f in json.load(open('files.json')):
        im=cv.imread(f)
        t=time.perf_counter()
        a=infer(im)
        sec=time.perf_counter()-t
        win=window(im,a) if len(a)>1 else [0,0,im.shape[1],im.shape[0]]
        x,y,w,h=win
        b=infer(im[y:h,x:w],x,y)
        data.append(dict(whole=a,zoom=b,win=win,seconds=[sec,time.perf_counter()-t-sec]))
        print(f.rsplit('/',1)[-1][:4],win,data[-1]['seconds'])
        for group in [a,b]:
            print([(round(d['score'],2),list(map(round,d['bounds']))) for d in group])
    json.dump(data,open('pred.json','w'),ensure_ascii=False)

"""Estimate nail boundaries from multiscale segmentation proposals. Outputs coordinates only."""
from infer import cv,np,infer
import sys,json,time,math
def rays(n,center):
    p=np.array(n['poly'])
    q=np.roll(p,-1,axis=0)
    steps=np.linspace(0,1,24,endpoint=False)
    d=(p[:,None,:]+(q-p)[:,None,:]*steps[None,:,None]).reshape(-1,2)-center
    angle=np.arctan2(d[:,1],d[:,0])
    ix=angle.argsort()
    return np.interp(theta,angle[ix],np.linalg.norm(d,axis=1)[ix],period=2*np.pi)
theta=np.arange(128)*np.pi/64
def refine(proposals,n,tip=False):
    l,t,r,b=n['bounds']
    center=np.array([(l+r)/2,(t+b)/2])
    scale=max(r-l,b-t)
    groups=[rays(n,center)]
    for group in proposals:
        for m in group:
            a,c,d,e=m['bounds']
            if m['score']>.48 and np.linalg.norm([(a+d-l-r)/2,(c+e-t-b)/2])<.15*scale and .62<(d-a)*(e-c)/((r-l)*(b-t))<1.5:
                groups.append(rays(m,center))
                break
    rad=np.median(groups,axis=0)
    if tip and len(groups)>=3:
        axis=np.array(n['axis'])
        direction=(np.cos(theta)*axis[0]+np.sin(theta)*axis[1])/np.linalg.norm(axis)
        extra=np.clip(np.quantile(groups,.85,axis=0)-rad,0,scale*.035)
        rad+=extra*np.clip((direction-.4)*2,0,1)
    rad=np.clip(rad,.84*groups[0],1.16*groups[0])
    for _ in range(10):
        rad=(np.roll(rad,1)+2*rad+np.roll(rad,-1))/4
    pts=center+np.stack([np.cos(theta),np.sin(theta)],axis=1)*rad[:,None]
    return dict(n,poly=pts.round(2).tolist(),bounds=[*pts.min(axis=0),*pts.max(axis=0)],votes=len(groups))
if __name__ == "__main__":
    g=json.load(open('../evidence/geometry.json'))
    plan=json.load(open('../evidence/plan.json'))
    from pathlib import Path
    for key,h in g.items():
        if key=='ref': continue
        start=time.monotonic()
        file=next(Path('../../../第一阶段测试素材').rglob(plan['hands'][key]['file']))
        im=cv.imread(str(file))
        from infer import window
        x,y,w,z=window(im,list(h['nails'].values()))
        proposals=[infer(im,flip=f,margin=True) for f in [False,True]]
        proposals.extend(infer(im[y:z,x:w],int(x),int(y),flip=f,margin=True) for f in [False,True])
        h['nails']={k:refine(proposals,n) for k,n in h['nails'].items()}
        h['refine']=round(time.monotonic()-start,3)
        print(key,h['refine'],[n['votes'] for n in h['nails'].values()],flush=True)
    json.dump(g,open('../evidence/geometry-consensus.json','x'))

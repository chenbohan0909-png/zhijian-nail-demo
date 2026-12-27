import cv2 as cv,numpy as np

def align(img,n):
    """Snap only distal points of the ordered radial contour to nearby image edges."""
    # Sample on both sides of the normal. Average signed gradients to suppress
    # highlights, penalize large shifts, then taper towards the lateral folds.
    p=np.asarray(n['poly'],dtype=np.float32)
    size=float(np.ptp(p,axis=0).max())
    if size<34:return n
    t=np.roll(p,-2,0)-np.roll(p,2,0)
    normal=np.stack((t[:,1],-t[:,0]),axis=1)/np.maximum(np.linalg.norm(t,axis=1,keepdims=True),.01)
    def sample(offset):
        coords=p[:,None,:]-.5+normal[:,None,:]*offset[None,:,None]
        return cv.remap(img,coords.astype(np.float32),None,cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE).astype(np.float32)
    def smooth(x,it):
        for _ in range(it):x=(np.roll(x,1,0)+2*x+np.roll(x,-1,0))/4
        return x
    offsets=np.linspace(-.075,.075,31)*size
    width=max(.8,size*.013)
    gradient=sample(offsets+width)-sample(offsets-width)
    strength=np.linalg.norm(smooth(gradient,5),axis=2)
    score=np.minimum(strength,105)-42*(offsets[None,:]/(.075*size))**2
    idx=score.argmax(axis=1)
    shift=offsets[idx]*np.clip((score.max(axis=1)-12)/30,0,1)
    axis=np.asarray(n["axis"],dtype=float)
    length=np.linalg.norm(axis)
    if not np.isfinite(length) or length<1:return n
    axis/=length
    weight=np.clip((normal@axis-.48)/.44,0,1)
    q=p+smooth(smooth(shift,14)*weight,6)[:,None]*normal
    if (q.min(0)<0).any() or (q.max(0)>img.shape[1::-1]).any():return n
    return dict(n,poly=q.round(2).tolist(),bounds=[*q.min(0),*q.max(0)])

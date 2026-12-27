"""Run in real/models with the same Python environment as locate.py."""
from pathlib import Path
import json,cv2 as cv,numpy as np
from edges import align
root=Path('../evidence/edge-check')
base=json.loads((root/'baseline.json').read_text())
plan=json.loads(Path('../evidence/plan.json').read_text())
# Visual estimates on the original 140px crops, before inspecting candidate results.
# H02 thumb runs outside the viewing window. These are exploratory, not clinical labels.
truth=[[25,27,25,22,26],[None,16,20,29,36],[24,24,25,25,24],[24,25,20,26,24],[21,22,19,18,25]]
errors=[]
for i,key in enumerate(['H01','H02','H03','H04','demo']):
    path=next(Path('../../../第一阶段测试素材').rglob(plan['hands'][key]['file'])) if i<4 else Path('../../../nail-ui/public/hand.jpg')
    image=cv.imread(str(path))
    assert image.shape[:2]==(base[str(i)]['height'],base[str(i)]['width'])
    row=[]
    for j,n in enumerate(base[str(i)]['nails'].values()):
        a,b,c,e=n['bounds']
        r=int(max(c-a,e-b)*.7)
        y=int((b+e)/2)-r
        new=align(image,n)
        assert cv.contourArea(np.float32(new['poly']))>0
        target=truth[i][j]
        if target is not None:
            row.append([abs((v-y)*70/r-target) for v in [b,new['bounds'][1]]])
    errors.extend(row)
    print(key,len(row),np.mean(row,axis=0).round(2))
before,after=np.array(errors).T
print(len(errors),before.mean(),after.mean(),sum(before-after>.5),sum(after-before>.5))
assert after.mean()<before.mean()

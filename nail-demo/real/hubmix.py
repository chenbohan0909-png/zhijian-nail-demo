"""AIHubMix async transport. No raw prompts, bytes, credentials or URLs in logs."""
from pathlib import Path
import os, sys, json, urllib.request as http, urllib.error, base64, time, re
HOST='https://aihubmix.com/'
MODEL='doubao-seedream-5-5'
def key():
    if os.environ.get('AIHUBMIX_API_KEY'): return os.environ['AIHUBMIX_API_KEY']
    if os.environ.get('NAIL_USE_EXISTING_HUBMIX')=='1':
        # Same opt-in credential source as the project's successfully used HubMix/check.py
        env=json.loads((Path.home()/'.claude/settings.json').read_text())['env']
        if env.get('ANTHROPIC_BASE_URL','').rstrip('/')+'/'==HOST or env.get('ANTHROPIC_BASE_URL','').startswith(HOST): return env['ANTHROPIC_API_KEY']
    raise ValueError('PROVIDER_DISABLED')
class NoRedirect(http.HTTPRedirectHandler):
    def redirect_request(self,*args):return None
def call(path,data=None,binary=False,timeout=75):
    if not path.startswith(HOST):raise ValueError('OUTPUT_INVALID')
    q=http.Request(path,json.dumps(data).encode() if data else None,{'Authorization':'Bearer '+key(),'Content-Type':'application/json'})
    with http.build_opener(NoRedirect).open(q,timeout=timeout) as r:
        limit=24*1024*1024
        raw=r.read(limit+1)
        if len(raw)>limit:raise ValueError('OUTPUT_INVALID')
        # read(n) can silently return a truncated PNG after a connection loss.
        if r.length not in (None,0):raise EOFError()
    return raw if binary else json.loads(raw)
def vision(x):
    if os.environ.get('NAIL_LIVE_VISION') != '1':
        raise ValueError('PROVIDER_DISABLED')
    content=[dict(type='text',text=x['prompt']),
             dict(type='image_url',image_url=dict(url='data:image/jpeg;base64,'+x['vision']))]
    data=dict(model='qwen3.8-flash',messages=[dict(role='user',content=content)],
              max_tokens=384,enable_thinking=False,stream=False)
    response=call(HOST+'v1/chat/completions',data,timeout=10)
    choice=response['choices'][0]
    if choice.get('finish_reason')!='stop': raise ValueError('OUTPUT_INVALID')
    return dict(note=choice['message']['content'])

def send(x):
    images=x['images']
    if len(images) not in [1,2]:raise ValueError('INVALID_INPUT')
    return call(HOST+'ai/v1/images/generations',dict(model=MODEL,images=images,prompt=x['prompt'],size=x['size'],n=1,**{'async':True}))['id']
def poll(job):
    if not re.fullmatch('[a-zA-Z0-9_-]{5,128}',job):raise ValueError('INVALID_ID')
    r=call(HOST+'ai/v1/images/'+job)
    data=dict(id=job,status=r['status'],cost=(r.get('usage') or {}).get('cost'),start=r.get('created_at'),end=r.get('completed_at'))
    if r['status']=='completed':
        data['download']=r['output'][0]['content_url']
    return data

def request(x):
    if 'vision' in x:return vision(x)
    if 'id' in x:return poll(x['id'])
    if 'download' in x:
        return dict(image=base64.b64encode(call(x['download'],binary=True)).decode())
    return {'id':send(x)}

if __name__=='__main__':
    try:
        x=json.load(sys.stdin)
        print(json.dumps(request(x)))
    except urllib.error.HTTPError as e:
        error={401:'PROVIDER_DISABLED',403:'PROVIDER_DISABLED',402:'QUOTA_EXCEEDED',429:'QUOTA_EXCEEDED',400:'INVALID_INPUT'}.get(e.code,'DELIVERY_UNKNOWN')
        # A rate-limited status read or expired media link is not a new order.
        if 'download' in x or ('id' in x and e.code==429):error='DELIVERY_UNKNOWN'
        print(json.dumps(dict(error=error,http=e.code)))
    except Exception as e:
        print(json.dumps(dict(error=str(e) if str(e) in ('PROVIDER_DISABLED','OUTPUT_INVALID','INVALID_INPUT') else 'DELIVERY_UNKNOWN')))

# Realism audit: compare brightness, colour and detail of game screenshots with real photographs.
# usage: python3 -I tools/realism_audit.py PHOTO_DIR SHOT.png [SHOT.png ...]   (photos are not in the repository)
import sys,glob,numpy as np
from PIL import Image
def st(f):
    im=Image.open(f).convert('RGB'); w,h=im.size
    im=im.resize((960,int(h*960/w)),Image.LANCZOS); a=np.asarray(im,float)/255; H=a.shape[0]
    y=a@[.2126,.7152,.0722]; mx=a.max(2); mn=a.min(2); sat=(mx-mn)/(mx+1e-3)
    g=slice(int(H*.5),int(H*.92)); r={}
    r['black point p2']=np.percentile(y,2); r['white point p98']=np.percentile(y,98); r['ground mean']=y[g].mean()
    r['ground saturation']=sat[g].mean(); r['ground sat spread']=sat[g].std()
    k=[]; z=y
    for s in (1,2,4,8,16):
        t=y[:H//s*s,:960//s*s].reshape(H//s,s,960//s,s).mean((1,3)); G=t[int(t.shape[0]*.5):int(t.shape[0]*.92)]
        d=np.hypot(np.diff(G,axis=0)[:,1:],np.diff(G,axis=1)[1:]); k.append(d.mean()/(G.mean()+.02))
        r[f'ground detail {s}px']=k[-1]
    green=(a[...,1]>a[...,2]*1.12)&(a[...,1]>=a[...,0]*.95)&(y<.6)
    if green.mean()>.01:
        q=a[green]; r['green R/G']=(q[:,0]/q[:,1]).mean(); r['green B/G']=(q[:,2]/q[:,1]).mean(); r['green sat']=sat[green].mean(); r['green luma spread']=y[green].std()/y[green].mean()
        # leaf-scale contrast, in and out of the light
        for n in (1,3):
            t=y[:H//n*n,:960//n*n].reshape(H//n,n,960//n,n).mean((1,3)); q=green[:H//n*n:n,:960//n*n:n][1:,1:]
            d=np.hypot(np.diff(t,axis=0)[:,1:],np.diff(t,axis=1)[1:]); r[f'foliage detail {n}px']=d[q].mean()/(t[1:,1:][q].mean()+.02)
    top=a[:int(H*.3)]; blue=(top[...,2]>top[...,0]*1.25)&(top[...,2]>.35)
    if blue.mean()>.15:
        q=top[blue]; r['sky saturation']=sat[:int(H*.3)][blue].mean(); r['sky brightness']=y[:int(H*.3)][blue].mean()
    return r
def tab(fs):
    R=[st(f) for f in fs]; return {k:np.array([q[k] for q in R if k in q]) for k in dict.fromkeys(k for q in R for k in q)}
def flat(f):
    try: w,h=Image.open(f).size
    except Exception: return False
    return 1.2<w/h<1.85
refs=[f for f in sorted(glob.glob(sys.argv[1]+'/*.jpg')) if flat(f)]; print(len(refs),'photos')
P=tab(refs); G=tab(sys.argv[2:])
for k,p in sorted(((k,p) for k,p in P.items() if k in G),key=lambda t:-abs(G[t[0]].mean()-t[1].mean())/(t[1].std()+1e-6)):
    print(f'{k:22s} photo {p.mean():.3f} +-{p.std():.3f}   game {G[k].mean():.3f}   gap {(G[k].mean()-p.mean())/p.std():+.1f} sd')

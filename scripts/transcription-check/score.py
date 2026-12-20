import json,re,sys
NUM={"40":"veertig","3":"drie","1":"een","2":"twee"}
def norm(t):
    t=t.lower().replace("single-sign-on","single sign on").replace("sign-on","sign on")
    t=re.sub(r"[^\w\s]"," ",t); w=[NUM.get(x,x) for x in t.split()]; return w
def wer(r,h):
    r,h=norm(r),norm(h); d=list(range(len(h)+1))
    for i in range(1,len(r)+1):
        p=d[:]; d[0]=i
        for j in range(1,len(h)+1): d[j]=min(p[j]+1,d[j-1]+1,p[j-1]+(r[i-1]!=h[j-1]))
    return d[len(h)]/max(1,len(r)),len(r)
ref=json.load(open("ref.json")); ref["me"]+= (ref.get("me2","") if "talkover" in sys.argv[1] else ""); lines=[l.rstrip("\n").split("\t") for l in open(sys.argv[1]) if l.startswith("LINE\t")]
for who,sp in (("me","Me"),("them","Them")):
    h=" ".join(l[3] for l in lines if l[2]==sp); w,n=wer(ref[who],h); print(f"  {sp}: WER {w*100:.1f}% over {n} words; {sum(1 for l in lines if l[2]==sp)} lines")
if len(sys.argv)>2:
    for l in lines: print("   ",l[1],l[2],l[3])

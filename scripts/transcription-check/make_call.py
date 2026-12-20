# Makes a made-up customer call (Dutch customer, English product owner) as two audio files, like the two sides the app records:
# <name>-me.f32 (your microphone, including the speakers' echo) and <name>-them.f32 (the call's audio), 16 kHz mono f32.
# macOS only (it uses `say` and `afconvert`). Needs numpy. Run it in an empty folder; also writes ref.json (what was said).
import subprocess,wave,json,numpy as np,sys
rng=np.random.default_rng(7)
SCRIPT=[
("me","Good afternoon, thanks for joining. I am Bram from the product team, and Anna is here as well. Can you tell me how your team handles payslips today?"),
("them","Goedemiddag Bram. Wij hebben veertig medewerkers en elke maand download ik alle loonstroken één voor één. Dat kost me ruim een uur, dus ik wil ze graag in één keer als een pdf exporteren."),
("me","That makes sense. Do your employees also use the portal themselves?"),
("them","Ja, maar ze vergeten steeds hun wachtwoord. We willen graag single sign-on met Microsoft Entra, kunnen jullie dat ondersteunen?"),
("me","We are looking into that. What about leave requests?"),
("them","Die willen mensen vanaf hun telefoon doen. Nu moet het op een computer, en dat is niet handig voor onze bakkers in de winkel."),
("me","Right. And how do you keep track of contracts that end?"),
("them","In een Excel lijst. Een herinnering drie maanden voor het einde van een tijdelijk contract zou echt helpen, want vorig jaar ben ik er een vergeten."),
("me","Understood. Is there anything in the reports that bothers you?"),
("them","De rapporten zijn alleen in het Engels. Mijn collega Sanne zou ze graag in het Nederlands willen hebben, met de bedragen in euro."),
("me","Good to know. I will send you the offer on Friday, and Anna will call you next Thursday about the export."),
("them","Prima, dank je wel. Tot volgende week."),
]
def tts(v,t,i):
    subprocess.run(["say","-v",v,"-o",f"u{i}.aiff",t],check=True)
    subprocess.run(["afconvert","-f","WAVE","-d","LEI16@16000","-c","1",f"u{i}.aiff",f"u{i}.wav"],check=True)
    w=wave.open(f"u{i}.wav"); a=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(np.float32)/32768; return a
voice={"me":"Daniel","them":"Ellen"}
utt=[tts(voice[s],t,i) for i,(s,t) in enumerate(SCRIPT)]
def build(hard,leak=None,delay=60,talkover=False):
    R=16000; me=[]; them=[]; t=0; places=[]
    for i,((s,_),a) in enumerate(zip(SCRIPT,utt)):
        places.append((s,t,a)); t+=len(a)+int(R*rng.uniform(.5,1.3))
    n=t+R*2; M=np.zeros(n,np.float32); T=np.zeros(n,np.float32)
    for s,st,a in places:
        (M if s=="me" else T)[st:st+len(a)]+=a
    # a short interjection by "me" while the customer is still talking (overlap)
    ov=tts("Daniel","Mm-hm, right.",99); st=places[3][1]+int(len(places[3][2])*0.5); M[st:st+len(ov)]+=ov*0.8
    if talkover:
        extra=tts('Daniel','Sorry to interrupt, but can you also tell me how many people use the app every day?',98); st=places[5][1]+int(len(places[5][2])*0.25); M[st:st+len(extra)]+=extra
    if hard:
        # the call audio arrives like a phone call: narrow band, quieter, with noise
        F=np.fft.rfft(T); fr=np.fft.rfftfreq(n,1/R); F[(fr<300)|(fr>3400)]=0; T=np.fft.irfft(F,n).astype(np.float32)*0.2
        T+=rng.normal(0,0.004,n).astype(np.float32)
        M*=0.5; M+=rng.normal(0,0.003,n).astype(np.float32)
    # without headphones the microphone also hears the speakers
    g=leak if leak is not None else (0.4 if hard else 0.3); d=int(R*delay/1000); lk=np.zeros(n,np.float32); lk[d:]=T[:-d]*g; M+=lk
    return np.clip(M,-1,1),np.clip(T,-1,1)
for name,hard,kw in (("clean",False,dict()),("hard",True,dict()),("headphones",False,dict(leak=0.0)),("loudecho",False,dict(leak=0.8,delay=250)),("talkover",False,dict(talkover=True))):
    M,T=build(hard,**kw); M.astype("<f4").tofile(f"{name}-me.f32"); T.astype("<f4").tofile(f"{name}-them.f32")
    print(name,len(M)/16000,"s")
json.dump({"me2":" Sorry to interrupt, but can you also tell me how many people use the app every day?","me":" ".join(t for s,t in SCRIPT if s=="me")+" Mm-hm, right.","them":" ".join(t for s,t in SCRIPT if s=="them")},open("ref.json","w"))

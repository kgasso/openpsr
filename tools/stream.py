import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from usbpcap import parse
def streams(path, dev=1):
    r=parse(path); t0=r[0]['ts']; ev=[]
    for x in r:
        if x['dev']!=dev or x['xf']!=3: continue
        d=x['data']
        if x['ep']==2 and (x['info']&1)==0 and d:
            ev.append((x['ts']-t0,'OUT',d))
        if x['ep']==0x81 and (x['info']&1)==1 and len(d)>2:
            payload=b''.join(d[i+2:i+64] for i in range(0,len(d),64))
            if payload: ev.append((x['ts']-t0,'IN',payload))
    return ev
if __name__=='__main__':
    ev=streams(sys.argv[1])
    for t,k,d in ev:
        print(f'{t:9.4f} {k:3} {len(d):5}B {d[:48].hex(" ")}{" ..." if len(d)>48 else ""}')

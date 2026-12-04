import struct, sys
def blocks(path):
    d=open(path,'rb').read(); i=0; tsres=[]
    while i+12<=len(d):
        bt,bl=struct.unpack_from('<II',d,i)
        body=d[i+8:i+bl-4]
        if bt==6:
            iface,tsh,tsl,cap,orig=struct.unpack_from('<IIIII',body,0)
            yield ((tsh<<32)|tsl)/1e6, body[20:20+cap]
        i+=bl
def parse(path):
    out=[]
    for ts,p in blocks(path):
        hl,irp,st,fn,info,bus,dev,ep,xf,dl=struct.unpack_from('<HQIHBHHBBI',p,0)
        stage=p[27] if xf==2 and hl>=28 else None
        data=p[hl:]
        out.append(dict(ts=ts,info=info,dev=dev,ep=ep,xf=xf,stage=stage,data=data,st=st))
    return out

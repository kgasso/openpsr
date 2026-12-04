import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from usbpcap import parse
names={0:'Reset',1:'ModemCtrl',2:'SetFlowCtrl',3:'SetBaudRate',4:'SetData',5:'GetModemStat',6:'SetEventChar',7:'SetErrorChar',9:'SetLatency',0xa:'GetLatency',0xb:'SetBitMode',0x90:'ReadEEPROM'}
def baud(v,i):
    sub=[0,4,2,1,3,5,6,7]; div=(v&0x3fff)*8+sub[((v>>14)&3)|((i>>8&1)<<2)]
    return 3000000*8/div if div else 3000000
r=parse(sys.argv[1]); t0=r[0]['ts']
for x in r:
    d=x['data']; t=x['ts']-t0
    if x['dev']!=1: continue
    if x['xf']==2 and x['stage']==0 and x['ep']==0 and (x['info']&1)==0 and len(d)>=8:
        bm,req,val,idx,ln=d[0],d[1],int.from_bytes(d[2:4],'little'),int.from_bytes(d[4:6],'little'),int.from_bytes(d[6:8],'little')
        if bm&0x60==0x40:
            extra=f' baud={baud(val,idx):.1f}' if req==3 else ''
            print(f'{t:9.4f} CTRL {names.get(req,req)} val=0x{val:04x} idx=0x{idx:04x}{extra}')
    if x['xf']==3 and x['ep']==2 and (x['info']&1)==0:
        print(f'{t:9.4f} OUT  {len(d)}B {d.hex(" ")}')
    if x['xf']==3 and x['ep']==0x81 and (x['info']&1)==1 and len(d)>2:
        print(f'{t:9.4f} IN   status={d[:2].hex()} {len(d)-2}B {d[2:].hex(" ")}')

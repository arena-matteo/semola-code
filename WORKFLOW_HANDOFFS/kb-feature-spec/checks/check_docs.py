import re,sys
kb=open('docs/KNOWLEDGE_BASE.md').read(); fe=open('docs/FEATURES.md').read(); sd=open('docs/STACK_DECISION.md').read()
ok=True
secs=re.split(r'\n## ',kb)
for l in 'abcdefghijklmnopq':
    s=[x for x in secs if x.startswith(l+'. ')]
    has=bool(s) and 'http' in kb and re.search(r'\[S\d+\]',s[0]) is not None
    print(f'topic {l}:', 'OK' if has else 'MISSING'); ok&=has
names=["Multi-root project explorer","Create file/folder with any extension","JSON/XML structure outline","YAML/TOML structure outline","Integrated terminal","Syntax detection and highlighting","Color themes","Formatter","User-defined formatting rules","Suggest save format","Epoch converter","JSON/XML/text comparator","Syntax-aware autocomplete","Portable","i18n IT/EN","Text conversions","Activity log","File and folder icons","Source control","Claude integration","Syntax color palettes"]
rows=[r for r in fe.splitlines() if re.match(r'\| [A-Z]{2}-\d\d \|',r)]
for n in names:
    inrow=any(n.lower() in r.lower() for r in rows)
    print(f'feature "{n}":', 'OK' if (n in fe and inrow) else 'MISSING'); ok&= n in fe and inrow
ids=[r.split('|')[1].strip() for r in rows]; print('rows',len(ids),'unique',len(set(ids))==len(ids))
from collections import Counter; print(Counter(r.split('|')[5].strip() for r in rows))
for r in rows:
    c=r.split('|'); 
    for d in c[7].split(','):
        d=d.strip()
        if d not in ('—','') and d not in ids: print('bad dep',c[1],d); ok=False
print('recommendation:', 'OK' if sd.rstrip().splitlines()[-1].startswith('**Adopt') else 'MISSING')
print('ALL', 'PASS' if ok else 'FAIL'); sys.exit(0 if ok else 1)

#!/usr/bin/env python3
"""Every state of a started journey on the lock screen, in the app's three languages, as one picture: docs/journey-lockscreen.png.
For reading the wording side by side. The sentences are the app's own (timetable/Localizable.xcstrings); the layout is drawn
here by hand after BudapestGONEWidgets/JourneyActivityWidget.swift: change both together.
  python3 app/scripts/journey-lockscreen-story.py      (needs Google Chrome; ~3 s)"""
import json, os, re, subprocess, tempfile
here = os.path.dirname(os.path.abspath(__file__))
X = json.load(open(os.path.join(here, '../timetable/Localizable.xcstrings')))['strings']

def tr(key, lang, *args):
    v = key if lang == 'en' else X.get(key, {}).get('localizations', {}).get(lang, {}).get('stringUnit', {}).get('value', key + ' ⚠ untranslated')
    for a in args: v = re.sub(r'%(\d\$)?@', lambda _: a, v, count=1)
    return v

COL = {'164B': '#009fe3;color:#fff', '61': '#ffd800;color:#000', '91': '#009fe3;color:#fff', 'M3': '#005ca5;color:#fff'}
bd = lambda l, sm=False: f'<span class="bd{" sm" if sm else ""}" style="background:{COL[l]}">{l}</span>'

def card(lang, kind, line, head, place, mins, after, trouble=None):
    L = lambda k, *a: tr(k, lang, *a)
    arrive = f'<span class=arr>{L("arrive %@", "23:19")}</span>'
    ban = ''
    if trouble:
        k, l, stop = trouble
        text = L('Risky change at %@', stop) if k == 'risky' else L('You won’t catch %@ at %@', l, stop)
        ban = f'<div class="ban {k}"><span class=chip>{L("Risky" if k == "risky" else "Missed")}</span>{text}</div>'
    if kind in ('walk', 'there'):
        s = f'{L("Walk to")} <b>{place}</b>' if kind == 'walk' else L('You’re there')
        return f'<div class=ls>{ban}<div class=in><div class="top base"><div class="l s17">{s}</div>{arrive}</div></div></div>'
    if kind == 'leave':
        a, b = (L('Leave on foot for %@') + ' ').split('%@')[:2]
        inner = f'<div class=s17>{a}<b>{place}</b>{b}</div>'
    elif kind == 'ride':
        a, b = (L('Get off %@ at') + ' ').split('%@')[:2]
        inner = f'<div class=h1><span class=g>{a.strip()}</span>{bd(line, True)}<span class=g>{b.strip()}</span></div><div class=big2>{place}</div>'
    else:
        inner = f'<div class=h1>{bd(line)}<span>{head}</span></div><div class=s15>{L("Leaves from")} <b>{place}</b></div>'
    last = not after
    right = f'<div class=r><div class=big>{mins}<small>min</small></div>{arrive if last else ""}</div>'
    foot = '' if last else f'<div class=ft><span>{L("then")}</span>{"<i>›</i>".join(bd(a, True) for a in after)}<span class=sp></span>{arrive}</div>'
    return f'<div class=ls>{ban}<div class=in><div class="top{" mid" if last else ""}"><div class=l>{inner}</div>{right}</div>{foot}</div></div>'

STATES = [
    ('Leaving home', ('leave', '164B', '', 'Községház utca', '8', ['164B', '61', '91', 'M3'])),
    ('Waiting', ('board', '164B', 'Hűvösvölgy', 'Községház utca', '3', ['61', '91', 'M3'])),
    ('On board', ('ride', '164B', '', 'Hűvösvölgy', '7', ['61', '91', 'M3'])),
    ('At a change', ('board', '61', 'Móricz Zsigmond körtér', 'Hűvösvölgy', '2', ['91', 'M3'])),
    ('Risky change ahead', ('ride', '61', '', 'Nagyajtai utca', '9', ['91', 'M3'], ('risky', '91', 'Nagyajtai utca'))),
    ('Missed change ahead', ('board', '91', 'Nyugati pályaudvar', 'Nagyajtai utca', '4', ['M3'], ('missed', 'M3', 'Nyugati pályaudvar'))),
    ('Last vehicle', ('ride', 'M3', '', 'Arany János utca', '2', [])),
    ('Last walk', ('walk', '', '', 'Hajós utca 14.', '', [])),
    ('There', ('there', '', '', '', '', [])),
]
CSS = '''*{box-sizing:border-box;margin:0}body{font-family:system-ui,"Helvetica Neue",sans-serif;background:linear-gradient(160deg,#3b4658,#1c222c);color:#fff;width:1290px;padding:30px 40px}
h1{font-size:15px;letter-spacing:.06em;color:#b8c4d4;margin-bottom:22px}.grid{display:grid;grid-template-columns:150px repeat(3,340px);gap:14px 18px;align-items:center}
.cap,.rl{font-size:13px;color:#c9d3e0;font-weight:600}.ls{width:340px;border-radius:26px;background:rgba(70,74,84,.78);overflow:hidden}.in{padding:14px 16px 12px}
.top{display:flex;align-items:flex-end;gap:10px}.top.mid{align-items:center}.top.base{align-items:baseline}.l{flex:1;min-width:0}.r{text-align:right}
.h1{display:flex;align-items:center;gap:7px;font-size:18px;font-weight:700;white-space:nowrap;overflow:hidden;min-height:24px}.g{font-weight:400;font-size:15px;color:rgba(235,235,245,.68)}
.s15,.s17{font-size:15px;color:rgba(235,235,245,.68);margin-top:3px;line-height:1.25}.s17{font-size:17px;margin:0}.s15 b,.s17 b{color:#fff;font-weight:600}.big2{font-size:19px;font-weight:700;margin-top:3px}
.big{font-size:28px;font-weight:700;line-height:26px;font-variant-numeric:tabular-nums}.big small{font-size:17px;font-weight:600;margin-left:3px}
.bd{display:inline-flex;align-items:center;justify-content:center;border-radius:6px;font-weight:700;width:48px;height:24px;font-size:14px;flex:none}.bd.sm{width:auto;min-width:30px;padding:0 6px;height:20px;font-size:13px;border-radius:5px}
.ft{display:flex;align-items:center;gap:5px;margin-top:10px;font-size:13px;color:rgba(235,235,245,.6);min-height:24px}.ft i{font-style:normal;opacity:.6}.sp{flex:1}.arr{font-size:13px;color:rgba(235,235,245,.6);white-space:nowrap}
.ban{display:flex;align-items:center;gap:8px;padding:8px 16px;font-size:13px;font-weight:600}.ban.missed{background:rgba(190,38,30,.55)}.ban.risky{background:rgba(200,130,10,.45)}
.chip{border-radius:99px;padding:2px 8px;font-size:12px;flex:none}.missed .chip{background:#dc2626}.risky .chip{background:#f59e0b;color:#000}'''
html = f'<!doctype html><meta charset=utf-8><style>{CSS}</style><h1>THE JOURNEY ON THE LOCK SCREEN · every state of one 4-vehicle journey</h1><div class=grid><div></div><div class=cap>English</div><div class=cap>Magyar</div><div class=cap>Português</div>'
for name, a in STATES: html += f'<div class=rl>{name}</div>' + ''.join(card(l, *a) for l in ['en', 'hu', 'pt-PT'])
with tempfile.NamedTemporaryFile('w', suffix='.html', delete=False) as f: f.write(html + '</div>')
out = os.path.join(here, '../docs/journey-lockscreen.png')
subprocess.run(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1.5',
                '--window-size=1290,1190', f'--screenshot={out}', 'file://' + f.name], check=True, capture_output=True)
print(out)

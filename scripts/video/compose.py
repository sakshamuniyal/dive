# Builds the demo video from record.mjs output: phone frames on a 1920x1080 card, captions beside them.
#   python3 scripts/video/compose.py [out.mp4]      (WORK=video-work by default; fonts in $WORK/font, see record.mjs)
import json, os, subprocess, sys
S = os.path.abspath(os.environ.get('WORK', 'video-work'))
R = S + '/rec'
OUT = sys.argv[1] if len(sys.argv) > 1 else S + '/dive-demo.mp4'
data = json.load(open(R + '/frames.json'))
frames, events = data['frames'], data['events']
T0 = frames[0]['t']
ev = {}
for e in events:
    key = e['name'] + ('' if e['name'] != 'wait' and e['name'] != 'say' else ':' + e.get('say', '')[:12])
    ev.setdefault(key, e['t'] - T0)
print({k: round(v, 1) for k, v in ev.items()})

# speed by stretch of raw time: the waiting card 3x, the quiet middle 2x
play = ev['play']; fall = ev['dive'] + 2.5; bell = ev['say:The bell! La']
SEG = [(0, ev['click'], 1), (ev['click'], play, 3), (play, fall, 1), (fall, bell - 1.0, 2), (bell - 1.0, 1e9, 1)]
def remap(t):
    out = 0
    for a, b, k in SEG:
        if t <= a: break
        out += (min(t, b) - a) / k
    return out
END = max(frames[-1]['t'] - T0, min(ev['end'], ev.get('proof', ev['end'])) + 10.5) + 1.5
TITLE = 3.5

# the phone track: every frame held until the next, on the new clock
with open(S + '/concat.txt', 'w') as f:
    for i, fr in enumerate(frames):
        a = remap(fr['t'] - T0); b = remap(frames[i + 1]['t'] - T0) if i + 1 < len(frames) else remap(END)
        if b - a <= 0: continue
        f.write(f"file '{R}/{fr['f']}'\nduration {b - a:.4f}\n")
    f.write(f"file '{R}/{frames[-1]['f']}'\n")
phone_len = remap(END)

import re
dive_ev = next(e for e in events if e['name'] == 'dive'); end_ev = next(e for e in events if e['name'] == 'end')
m = re.search(r'([+−-]\d+) if nobody calls it', dive_ev.get('let', '')); DIVE_PAYS = (m.group(1) + ' if nobody calls it.') if m else 'It pays if nobody calls it.'
mine, why = end_ev.get('mine') or '', end_ev.get('why') or []
called = re.search(r'Called by (\d+)', mine); words = {1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five'}
fine = next((w.split(' ')[0] for w in why if 'dive was called' in w), '')
if 'Dived' in mine and called: VERDICT = ('Caught.', f'{words.get(int(called.group(1)), called.group(1))} bots called the dive.\nA called diver pays a fine.\nCalling is how the table fights back.')
elif 'Dived' in mine: VERDICT = ('Nobody called it.', 'The dive paid.\n' + end_ev.get('head', ''))
else: VERDICT = ('The reveal.', end_ev.get('head', ''))
print('verdict', VERDICT, '| dive', DIVE_PAYS)
END_AT = min(ev['end'], ev.get('proof', ev['end']))   # the results card, whichever marker came first
caps = [  # (raw start, headline, lines)
    (0, 'Every climber is a stock.', 'Six climbers, 60 seconds, secret bets.\nYou can short anyone, even yourself.'),
    (ev['click'], 'One click. No wallet.', 'The browser makes a throwaway key.\nThe entry goes into a vault on Solana.'),
    (ev['wait:Moving the t'], 'MagicBlock private rollup', 'The table moves to a private rollup.\nYour bets sit in an account\nonly your key can read.'),
    (ev['wait:Rolling the '], 'VRF plus secret salts', 'MagicBlock VRF, mixed with every\nplayer’s salt. Nobody knows the seed.'),
    (play, 'Hold to push.', 'Faster, but you slip more near the top.\nThe other five are bots, labelled.'),
    (ev['back'], 'Back or short anyone.', 'Back: win if they don’t fall.\nShort: win if they fall.\nButtons show what 100 chips win.'),
    (ev['plan'], 'Short yourself...', 'Plan dive bets against\nyour own climber.'),
    (ev['dive'], '...then let go.', 'A dive looks exactly like a slip.\n' + DIVE_PAYS),
    (fall, 'Slip or dive?', 'Everyone gets 5 seconds to call it.\nA wrong call costs the caller.'),
    (ev['locked'], 'Bets lock at 45 seconds.', 'Prices are public.\nBets stay private until the bell.'),
    (bell, 'The bell. Every bet flips open.', 'Each fall is stamped\nslipped or dived.'),
    (END_AT, *VERDICT),
    (END_AT + 3.5, 'Checked, and paid on Solana.', 'The browser replays the round from\nthe seed and moves published at\nthe bell. The payout is on devnet.'),
    (END_AT + 7.0, 'Play again.', 'Awards to collect, a best to beat.\nSolo, on Solana, or with friends\nby link.'),
]
caps.sort(key=lambda c: c[0])
BC = S + '/font/bc800.ttf'; BR = S + '/font/b500.ttf'
filters = []
def txt(name, s):
    p = f'{S}/cap-{name}.txt'; open(p, 'w').write(s); return p
for i, (raw, head, lines) in enumerate(caps):
    a = remap(raw) + TITLE; b = (remap(caps[i + 1][0]) if i + 1 < len(caps) else phone_len) + TITLE
    fade = f"alpha='if(lt(t,{a:.2f}+0.35),(t-{a:.2f})/0.35,1)'"
    filters.append(f"drawtext=fontfile={BC}:textfile={txt(f'h{i}', head)}:fontsize=68:fontcolor=0xf0fbf7:x=880:y=330:enable='between(t,{a:.2f},{b:.2f})':{fade}")
    filters.append(f"drawtext=fontfile={BR}:textfile={txt(f's{i}', lines)}:fontsize=40:line_spacing=16:fontcolor=0xa9d0cc:x=880:y=440:enable='between(t,{a:.2f},{b:.2f})':{fade}")
fast = [(remap(a) + TITLE, remap(b) + TITLE, k) for a, b, k in SEG if k > 1 and b < 1e9]
for a, b, k in fast:
    filters.append(f"drawtext=fontfile={BC}:text='{k}× speed':fontsize=34:fontcolor=0x062b30:box=1:boxcolor=0xffd23f:boxborderw=10:x=880:y=200:enable='between(t,{a:.2f},{b:.2f})'")
filters.append(f"drawtext=fontfile={BC}:text='Dive':fontsize=44:fontcolor=0xffd23f:x=880:y=90:enable='between(t,{TITLE},{TITLE + phone_len:.2f})'")
filters.append(f"drawtext=fontfile={BR}:text='Real round on Solana devnet and MagicBlock’s private rollup. Test tokens only.':fontsize=26:fontcolor=0x7fb0ae:x=880:y=985:enable='gte(t,{TITLE})'")

title_txt = txt('title', 'Every climber is a stock.\nYou can short yourself.')
end_txt = txt('end', 'Play solo or with friends by link.\nPrivate rollup · VRF · Hydra crank\nPayout on Solana. Test tokens only.')
total = TITLE + phone_len + 4.5
cards = (
    f"drawtext=fontfile={BC}:text='DIVE':fontsize=220:fontcolor=0xffd23f:x=(w-text_w)/2:y=230:enable='lt(t,{TITLE})',"
    f"drawtext=fontfile={BC}:textfile={title_txt}:fontsize=64:line_spacing=10:fontcolor=0xf0fbf7:x=(w-text_w)/2:y=520:enable='lt(t,{TITLE})',"
    f"drawtext=fontfile={BR}:text='Solana Blitz v11 · built on MagicBlock':fontsize=36:fontcolor=0xa9d0cc:x=(w-text_w)/2:y=720:enable='lt(t,{TITLE})',"
    f"drawtext=fontfile={BC}:text='DIVE':fontsize=180:fontcolor=0xffd23f:x=(w-text_w)/2:y=230:enable='gte(t,{TITLE + phone_len})',"
    f"drawtext=fontfile={BC}:textfile={end_txt}:fontsize=58:line_spacing=12:fontcolor=0xf0fbf7:x=(w-text_w)/2:y=480:enable='gte(t,{TITLE + phone_len})'"
)
graph = (
    f"color=c=0x062b30:s=1920x1080:r=30:d={total:.2f}[bg];"
    f"[0:v]scale=-2:1000,setsar=1,fps=30,tpad=start_duration={TITLE}:start_mode=clone:stop_duration=6:stop_mode=clone[ph];"
    f"[bg][ph]overlay=x=330:y=40:enable='between(t,{TITLE},{TITLE + phone_len:.2f})':shortest=0[v0];"
    f"[v0]{','.join(filters)},{cards},format=yuv420p[v]"
)
open(S + '/graph.txt', 'w').write(graph)
cmd = ['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', S + '/concat.txt', '-/filter_complex', S + '/graph.txt',
       '-map', '[v]', '-t', f'{total:.2f}', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', OUT]
subprocess.run(cmd, check=True)
print('wrote', OUT, f'{total:.1f} s')

/**
 * Starter templates: small, already-playable documents to remix, plus every
 * campaign level decompiled into raw editor objects.
 */
import { getLevel, LEVELS } from '../levels/index';
import { SONGS } from '../songs/index';
import { quick } from './analysis';
import { decompileLevel } from './compile';
import { fitTunnel } from './tools';
import { defaultParams, emptyDoc, normalizeDoc, type DocObject, type EditorDoc, type ParamValue } from './doc';

export interface Template { id: string; name: string; blurb: string; make(songId: string): EditorDoc }

function builder(songId: string, name: string) {
  const d = emptyDoc(songId);
  d.name = name;
  const add = (kind: string, beat: number, y = 0, p: Record<string, ParamValue> = {}) => {
    const o: DocObject = { id: d.nextId++, kind, beat, y, p: { ...defaultParams(kind), ...p } };
    d.objects.push(o);
    return o;
  };
  return { d, add, done: () => normalizeDoc(d) };
}

export const TEMPLATES: Template[] = [
  {
    id: 'empty', name: 'Empty track', blurb: 'Just the song. Sections and checkpoints are already there.',
    make: (songId) => builder(songId, 'NEW LEVEL').done(),
  },
  {
    id: 'jumps', name: '8-bar jump pattern', blurb: 'Spikes on the beat, a double, a pit, a block hop: the basics.',
    make(songId) {
      const b = builder(songId, 'JUMP PATTERN');
      const pattern: Array<[string, number, Record<string, ParamValue>?]> = [
        ['spike', 8.5], ['spike', 10.5], ['spike', 12.5], ['spike', 13.5], ['pit', 16.15, { len: 0.7 }],
        ['spike', 18.5], ['spike', 19.5, { count: 2 }], ['spike', 22.5], ['spike', 24.5], ['spike', 26.5],
        ['pit', 28.15, { len: 0.7 }], ['spike', 30.5], ['spike', 32.5], ['spike', 34.5], ['spike', 36.5, { count: 3 }],
      ];
      for (const [k, beat, p] of pattern) b.add(k, beat, 0, p);
      return b.done();
    },
  },
  {
    id: 'jet', name: 'Jet tunnel', blurb: 'Hold to fly a tunnel fitted to the rhythm of your holds.',
    make(songId) {
      const b = builder(songId, 'JET TUNNEL');
      b.add('spike', 8.5); b.add('spike', 12.5);
      b.add('mode', 16, 0, { mode: 'jet', ceil: 8 });
      const holds: Array<[number, number]> = [[17, 1], [19, 1], [21, 1.5], [25, 1], [27, 1], [29, 0.5], [31, 1], [33, 1], [35, 1.5], [39, 1], [41, 1], [43, 1]];
      for (const [beat, hold] of holds) b.add('tap', beat, 0, { hold });
      b.add('mode', 48, 0, { mode: 'runner', ceil: 0 });
      b.add('spike', 52.5); b.add('spike', 54.5);
      // walls hugging the path the holds fly
      const d = b.done();
      const q = quick(d);
      d.objects.push(...fitTunnel(d, q.path, 17.5, 46, { gap: 4.4, ceil: 8, every: 0.5 }));
      return normalizeDoc(d);
    },
  },
  {
    id: 'flip', name: 'Flip alley', blurb: 'Gravity flips on the beat between floor and ceiling spikes.',
    make(songId) {
      const b = builder(songId, 'FLIP ALLEY');
      b.add('spike', 8.5); b.add('spike', 12.5);
      b.add('mode', 16, 0, { mode: 'flip', ceil: 6 });
      let top = false;
      for (let beat = 18; beat < 46; beat += 2) {
        b.add('tap', beat);
        top = !top;
        // spikes on the side the runner just left
        b.add('spike', beat + 1, top ? 0 : 6, { dir: top ? 'up' : 'down', tap: false });
      }
      b.add('mode', 48, 0, { mode: 'runner', ceil: 0 });
      return b.done();
    },
  },
];

/** Campaign levels as editable starting points ("remix in editor"). */
export function campaignTemplates(): Template[] {
  return LEVELS.map((e) => ({
    id: `campaign:${e.id}`, name: e.name, blurb: `The full campaign level, as raw objects. ${e.tagline ?? ''}`.trim(),
    make: () => decompileLevel(getLevel(e.id), { name: `${e.name} REMIX`, author: '' }),
  }));
}

export function songLabel(songId: string): string {
  const s = SONGS[songId];
  return s ? `${s.title} · ${s.bpm} BPM` : songId;
}

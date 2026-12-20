// npm install --prefix .work/film kokoro-js@1.2.1
// After the first model download, synthesis and mixing are fully local.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const folder = resolve('.work/film');
const require = createRequire(folder + '/package.json');
const { KokoroTTS } = await import(pathToFileURL(require.resolve('kokoro-js')));
process.chdir(folder);
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {dtype:'q8',device:'cpu'});
const timeline = JSON.parse(readFileSync('timeline.json','utf8'));
const ffmpeg = (...args) => execFileSync('ffmpeg',['-loglevel','error','-y', ...args]);
const probe = file => Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',file],{encoding:'utf8'}));
mkdirSync('voice',{ recursive:true });
const lines = [], info = [];
for (const [i, {text, from, to}] of timeline.entries()) {
  const speech = text.replaceAll('WarmRoute','Warm Route').replaceAll('Seva','Say va')
    .replaceAll('DynamoDB','Dynamo D B').replaceAll('ExtendDB','Extend D B')
    .replace('Hisaab barabar','Hisahb baraabar').replaceAll('AWS','A W S').replaceAll('API','A P I');
  const raw = 'voice/' + i + '.wav', transcript = raw + '.txt';
  if (!existsSync(transcript) || !existsSync(raw) || readFileSync(transcript,'utf8') !== speech) {
    const audio = await tts.generate(speech,{voice:'af_heart',speed:1.01});
    await audio.save(raw);
    writeFileSync(transcript, speech);
  }
  const duration = to - (i ? from : 0);
  const speed = Math.max(1,probe(raw)/(duration - .38));
  const stem = 'voice/line-' + i + '.wav';
  ffmpeg('-i',raw,'-af',`atempo=${speed},adelay=120:all=1,apad,atrim=duration=${duration}`,'-ar','48000','-ac','1',stem);
  lines.push({ stem, at: i ? from : 0 });
  info.push({line:i+1,from,to,speed});
  console.log(i+1,speed.toFixed(2));
}
writeFileSync('mix.json', JSON.stringify(info,null,2));
const film = 'warmroute-demo-silent.mp4';
const length = probe(film);
// Each line starts at the moment it was filmed. Joining the trimmed clips end to end drifted by
// almost a second over the film, so they are mixed onto one track at their own offsets.
ffmpeg(...lines.flatMap(l => ['-i', l.stem]), '-filter_complex',
  lines.map((l, i) => `[${i}:a]adelay=${Math.round(l.at * 1000)}:all=1[d${i}]`).join(';') + ';' +
  lines.map((_, i) => `[d${i}]`).join('') + `amix=inputs=${lines.length}:normalize=0:duration=longest,apad,atrim=duration=${length.toFixed(3)},` +
  'loudnorm=I=-16:TP=-1.5:LRA=8,aresample=48000', '-ar', '48000', 'voice.wav');
assert.ok(Math.abs(probe(film) - probe('voice.wav')) < .15, 'audio and video must be from the same take');
ffmpeg('-i',film,'-i','voice.wav','-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','160k','-movflags','+faststart','warmroute-final.mp4');
assert.ok(probe('warmroute-final.mp4') < 180);

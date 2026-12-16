# unSuno: de-AI your Suno songs

**A free Suno artifact remover.** It makes the AI voice sound more natural, takes the metallic ring and the airy, breathy hiss out of Suno songs, opens the stereo and masters the result. No plugins, no account, nothing uploaded.

**[Use it in your browser](https://anomo1.github.io/unsuno/)** or **[download unSuno.exe](https://github.com/Anomo1/unsuno/releases/latest)** (Windows, 3 MB, no install)

![unSuno after fixing a song: the waveform, a switch between Original and unSuno, a volume slider, and buttons to save as MP3 or WAV](https://anomo1.github.io/unsuno/screen.png)

## How to use it

1. Drop a Suno song (MP3, WAV, M4A, FLAC, OGG) on the window.
2. Wait about a minute or two. The first song takes a little longer, because the voice tool (155 MB) is fetched once and then kept on your device.
3. Flip between **Original** and **unSuno**. Both play at the same volume, so you judge the sound and not the loudness.
4. Save as MP3 or WAV.

Windows may warn you because the app is not signed. Click **More info**, then **Run anyway**.

## What it fixes in AI music

| Problem in Suno songs | What unSuno does |
|---|---|
| Voice too even, glassy and breathy | Finds the voice in the full song, gives syllables the rise and fall of a recorded singer, and calms the hiss and the glassy top. Pitch and timing are never touched. |
| Metallic, robotic ring | Finds the steady tones every 200 Hz that Suno leaves behind and turns them down. Songs without them are left alone. |
| Foggy synths, airy hiss | Splits the sound into notes, hits and air, and turns down only the air. |
| Narrow, flat stereo | Opens the sides, adds a short room, keeps the bass in the centre. The mono sound stays the same. |
| Thin gaps between hits | Lifts them band by band, the way records are mixed. |
| Uneven tone and loudness | Nudges the tone toward commercial records and masters to about -11 LUFS, peaks under -1 dBTP. |

## Measured

- In three full Suno songs the rise and fall between syllables grew from 4.1 to 4.7 dB on average. Nine real singers averaged 5.9 dB. So the voice gets closer, not all the way.
- On five Suno songs, the air between 2 and 4 kHz dropped by 4.7 dB on average compared with the notes around it.
- [Audiobox Aesthetics](https://github.com/facebookresearch/audiobox-aesthetics), a quality model from Meta, scored all five the same or slightly higher afterwards (production quality +0.06, enjoyment +0.12 on a 10 point scale). These are small steps, so trust your ears.
- The 200 Hz ring stood 1.7 to 2.8 dB above its surroundings in four Suno songs and about 0.3 dB after.

## What it does not do

- It does not repair a wobbly AI voice, smeared words or a weak melody.
- It does not try to fool AI detectors and makes no claim about them.

## Questions

**What does "de-AI" a Suno song mean here?**
It means cleaning up the sound that gives AI songs away: a metallic ring, airy hiss stuck to the voice and synths, a narrow stereo picture and thin spots between drum hits. The notes, words and singer stay the same.

**How do I remove the metallic or robotic sound from a Suno song?**
Drop the MP3 or WAV into unSuno. Suno songs carry steady tones every 200 Hz. unSuno finds them, turns them down and leaves the rest of the song alone.

**How do I get rid of airy, breathy Suno vocals and synths?**
unSuno finds the voice in the song and treats it on its own: less hiss and more life between syllables, while pitch and timing stay as they were. In the rest of the music it splits the sound into notes, hits and air, and turns down only the air.

**Is it free? Is my song uploaded?**
It is free and open source. Your song never leaves your device: all the work happens in your browser or in the Windows app. The first song fetches a 155 MB voice tool once, and after that it is kept on your device.

**Does the voice step work everywhere?**
It needs a computer with a fairly recent graphics card, and Chrome, Edge or the Windows app. On phones and older machines that one step is left out and everything else still runs. You can also skip it with one click.

**Does it work with Udio and other AI music generators?**
You can drop in any song. It was built and measured on Suno songs, so expect the best results there.

## Build it yourself

```
cd app
npm install
node build.mjs
```

This writes the one-file web app to `dist/unSuno.html`. For the Windows app you also need Rust: `powershell -File app/build-exe.ps1`. The sound engine is one readable file, [`app/src/engine.js`](app/src/engine.js).

## Licence

MIT. The voice is found with [htdemucs](https://github.com/facebookresearch/demucs) (Meta, MIT) in a [web version by monteslu](https://huggingface.co/monteslu/htdemucs-web-onnx) (MIT), running on [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT). MP3 export uses [lamejs](https://github.com/shijinyu/lamejs) (LGPL-3.0). The font is Gabarito (OFL).

Not made by or connected to Suno. Suno is a trademark of its owner.

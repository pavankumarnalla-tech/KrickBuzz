import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapSpeechRecognitionError,
  speakAnswerText,
  stopSpeaking,
  stripMarkdownForSpeech,
} from '../src/utils/voiceAsk.js';

test('1. Detects SpeechRecognition / webkitSpeechRecognition and unsupported browsers', () => {
  assert.equal(getSpeechRecognitionConstructor({}), null);
  assert.equal(isSpeechRecognitionSupported({}), false);

  function FakeRec() {}
  assert.equal(getSpeechRecognitionConstructor({ SpeechRecognition: FakeRec }), FakeRec);
  assert.equal(getSpeechRecognitionConstructor({ webkitSpeechRecognition: FakeRec }), FakeRec);
  assert.equal(isSpeechRecognitionSupported({ webkitSpeechRecognition: FakeRec }), true);
});

test('2. Maps microphone permission denial and speech recognition errors clearly', () => {
  assert.match(mapSpeechRecognitionError('not-allowed'), /permission was denied/i);
  assert.match(mapSpeechRecognitionError('service-not-allowed'), /permission was denied/i);
  assert.match(mapSpeechRecognitionError('no-speech'), /No speech/i);
  assert.match(mapSpeechRecognitionError('audio-capture'), /No microphone/i);
  assert.equal(mapSpeechRecognitionError('aborted'), '');
});

test('3. SpeechSynthesis helpers strip Markdown, speak, and stop cleanly', () => {
  assert.equal(
    stripMarkdownForSpeech('**Southern Strikers** are `45/2` — [View](/match/demo)'),
    'Southern Strikers are 45/2 — View'
  );

  // Unsupported TTS
  let errMsg = '';
  const unsup = speakAnswerText('Hello', {
    windowObj: {},
    onError: (m) => {
      errMsg = m;
    },
  });
  assert.equal(unsup.supported, false);
  assert.match(errMsg, /not supported/i);

  // Supported TTS: cancels previous, speaks stripped text, and stops
  let cancelled = 0;
  let spoken = null;
  let started = false;
  let ended = false;

  class FakeUtterance {
    constructor(text) {
      this.text = text;
    }
  }

  const fakeWin = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      cancel() {
        cancelled += 1;
      },
      speak(utt) {
        spoken = utt;
        utt.onstart?.();
        utt.onend?.();
      },
    },
  };

  assert.equal(isSpeechSynthesisSupported(fakeWin), true);
  const res = speakAnswerText('**Score:** 45/2', {
    windowObj: fakeWin,
    onStart: () => {
      started = true;
    },
    onEnd: () => {
      ended = true;
    },
  });
  assert.equal(res.speaking, true);
  assert.equal(cancelled, 1);
  assert.equal(spoken.text, 'Score: 45/2');
  assert.equal(started, true);
  assert.equal(ended, true);

  stopSpeaking(fakeWin);
  assert.equal(cancelled, 2);
});

test('4. AskMatchPanel wires mic button, shared onAsk submission, speaker Listen/Stop, and status indicators', () => {
  const panel = readFileSync(
    new URL('../src/components/match/AskMatchPanel.jsx', import.meta.url),
    'utf8'
  );

  assert.match(panel, /handleToggleVoiceInput/);
  assert.match(panel, /submitQuestionText\(transcript\)/);
  assert.match(panel, /await onAsk\(trimmed\)/);
  assert.match(panel, /handleToggleSpeak/);
  assert.match(panel, /Listening\.\.\. Speak your cricket question now\./);
  assert.match(panel, /Processing your question with live match data\.\.\./);
  assert.match(panel, /Read answer aloud/);
  assert.match(panel, /Stop reading answer aloud/);
});

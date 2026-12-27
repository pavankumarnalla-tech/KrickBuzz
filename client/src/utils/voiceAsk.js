export function getSpeechRecognitionConstructor(
  windowObj = typeof window !== 'undefined' ? window : null
) {
  if (!windowObj) return null;
  return windowObj.SpeechRecognition || windowObj.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(
  windowObj = typeof window !== 'undefined' ? window : null
) {
  return Boolean(getSpeechRecognitionConstructor(windowObj));
}

export function isSpeechSynthesisSupported(
  windowObj = typeof window !== 'undefined' ? window : null
) {
  return Boolean(
    windowObj &&
      'speechSynthesis' in windowObj &&
      typeof windowObj.SpeechSynthesisUtterance === 'function'
  );
}

export function mapSpeechRecognitionError(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in browser settings or type your question.';
    case 'no-speech':
      return 'No speech was detected. Please try speaking again.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'network':
      return 'Speech recognition network error. Please try again or type your question.';
    case 'aborted':
      return '';
    default:
      return 'Voice recognition failed. Please try again or type your question.';
  }
}

export function stripMarkdownForSpeech(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_~#>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speakAnswerText(
  text,
  {
    windowObj = typeof window !== 'undefined' ? window : null,
    onStart,
    onEnd,
    onError,
  } = {}
) {
  if (!isSpeechSynthesisSupported(windowObj)) {
    const message = 'Text-to-speech is not supported in this browser.';
    onError?.(message);
    return { supported: false, speaking: false, error: message };
  }

  const spokenText = stripMarkdownForSpeech(text);
  if (!spokenText) {
    return { supported: true, speaking: false };
  }

  try {
    windowObj.speechSynthesis.cancel();
    const utterance = new windowObj.SpeechSynthesisUtterance(spokenText);
    utterance.lang = 'en-US';
    utterance.rate = 1;
    utterance.onstart = () => onStart?.();
    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onError?.('Unable to read this answer aloud.');
    windowObj.speechSynthesis.speak(utterance);
    return { supported: true, speaking: true };
  } catch {
    const message = 'Unable to read this answer aloud.';
    onError?.(message);
    return { supported: true, speaking: false, error: message };
  }
}

export function stopSpeaking(
  windowObj = typeof window !== 'undefined' ? window : null
) {
  try {
    windowObj?.speechSynthesis?.cancel();
  } catch {
    // ignore cleanup errors
  }
}

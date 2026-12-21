import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Voice input through the browser's own speech recognition (Siri dictation
 * in Safari on the iPhone, Google's in Chrome). Text arrives live while
 * speaking; `onText` gets what was said so far, finished and pending parts
 * together, each time it changes. Where the browser has none (Firefox), or
 * blocks it (Brave answers "network"), `supported` is false or `error` says so.
 */

interface RecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface RecognitionErrorLike {
  error: string;
}

interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: RecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type RecognizerConstructor = new () => Recognizer;

function recognizerConstructor(): RecognizerConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & {
    SpeechRecognition?: RecognizerConstructor;
    webkitSpeechRecognition?: RecognizerConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERROR_MESSAGES: Record<string, string> = {
  "not-allowed": "Microphone access was denied.",
  "service-not-allowed": "This browser doesn't allow voice input.",
  network: "Voice input isn't available in this browser.",
  "audio-capture": "No microphone found.",
};

export function useDictation(lang: string, onText: (spoken: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognizerRef = useRef<Recognizer | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const supported = recognizerConstructor() != null;

  const stop = useCallback(() => {
    recognizerRef.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Ctor = recognizerConstructor();
    if (Ctor == null) return;
    recognizerRef.current?.abort();
    const recognizer = new Ctor();
    recognizer.lang = lang;
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.onresult = (event) => {
      let spoken = "";
      for (let i = 0; i < event.results.length; i++) {
        spoken += event.results[i][0].transcript;
      }
      onTextRef.current(spoken.trim());
    };
    recognizer.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      setError(ERROR_MESSAGES[event.error] ?? `Voice input failed (${event.error}).`);
    };
    recognizer.onend = () => {
      if (recognizerRef.current === recognizer) recognizerRef.current = null;
      setListening(false);
    };
    recognizerRef.current = recognizer;
    setError(null);
    setListening(true);
    try {
      recognizer.start();
    } catch {
      recognizerRef.current = null;
      setListening(false);
      setError("Voice input couldn't start.");
    }
  }, [lang]);

  useEffect(() => () => recognizerRef.current?.abort(), []);

  return { supported, listening, error, start, stop };
}

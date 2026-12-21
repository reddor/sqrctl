import { readPreset } from './model';
import feedbackDelay from './feedback-delay.json';
import factoryLibrary from './library.json';

export const feedbackDelayPreset = readPreset(feedbackDelay);
export const builtins = [...factoryLibrary.map(readPreset), feedbackDelayPreset];
export const formantVoicePreset = builtins.find(p => p.id === 'sqrctl.formant-voice')!;
export const starterSynthPreset = builtins.find(p => p.id === 'sqrctl.starter-synth')!;
export const gainPreset = builtins.find(p => p.id === 'sqrctl.level')!;

import assert from 'node:assert/strict';
import test from 'node:test';
import { composeMedicalMessage, locations, medicalLabels, requests, severities } from '../src/ui/medical/model';
import type { MedicalSelection } from '../src/ui/medical/model';
import type { Language } from '../electron/contracts';

const languages: Language[] = ['RU', 'KZ', 'EN'];

test('medical choices have labels and spoken sentences in every language', () => {
  for (const language of languages) {
    const labels = medicalLabels[language];
    for (const location of locations) {
      assert.ok(labels.location[location], `${language} ${location} label`);
      assert.ok(labels.painSentence[location], `${language} ${location} speech`);
    }
    for (const severity of severities) assert.ok(labels.severitySentence[severity], `${language} ${severity}`);
    for (const request of requests) assert.ok(labels.requestSentence[request], `${language} ${request}`);
  }
});

test('message composes pain, severity, and request in the selected language', () => {
  const selection: MedicalSelection = { location: 'left-arm', severity: 'severe', request: 'nurse' };
  for (const language of languages) {
    const labels = medicalLabels[language];
    assert.equal(composeMedicalMessage(selection, language), `${labels.painSentence['left-arm']} ${labels.severitySentence.severe} ${labels.requestSentence.nurse}`);
  }
});

test('request can be spoken alone and severity never appears without a pain location', () => {
  assert.equal(composeMedicalMessage({ location: null, severity: 'severe', request: 'doctor' }, 'EN'), 'Please call a doctor.');
  assert.equal(composeMedicalMessage({ location: null, severity: null, request: null }, 'EN'), '');
});

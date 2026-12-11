import { useEffect, useRef, useState } from 'react';
import type { Language } from '../../../electron/contracts';
import { composeMedicalMessage, locations, medicalLabels, requests, severities } from './model';
import type { MedicalSelection } from './model';
import './medical.css';

export interface MedicalBoardProps {
  language: Language;
  onSpeak: (message: string, language: Language) => void;
  onBack: () => void;
}

const emptySelection: MedicalSelection = { location: null, severity: null, request: null };

export default function MedicalBoard({ language, onSpeak, onBack }: MedicalBoardProps) {
  const [selection, setSelection] = useState<MedicalSelection>(emptySelection);
  const [otherPhrases, setOtherPhrases] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  const t = medicalLabels[language];
  const message = composeMedicalMessage(selection, language);
  const shownRequests = otherPhrases ? requests.slice(4) : requests.slice(0, 4);

  return <section className="medical-board" aria-label={t.title}>
    <header className="medical-heading">
      <div><h1 ref={title} tabIndex={-1}>{t.title}</h1><p>{t.instruction}</p></div>
      <button type="button" data-gaze-id="medical-back" className="medical-button medical-button--back" onClick={onBack}>← {t.back}</button>
    </header>
    <div className="medical-main">
      <section className="medical-card medical-body-card" aria-labelledby="medical-pain-title">
        <h2 id="medical-pain-title">{t.pain}</h2>
        <div className="medical-body-diagram" role="group" aria-label={t.body}>
          <span className="medical-body-figure" aria-hidden="true"><span className="medical-body-figure__head"/><span className="medical-body-figure__torso"/><span className="medical-body-figure__arms"/><span className="medical-body-figure__legs"/></span>
          {locations.map((location) => <button key={location} type="button" data-gaze-id={`medical-location-${location}`}
            className={`medical-button medical-location medical-location--${location}${selection.location === location ? ' medical-button--selected' : ''}`}
            aria-pressed={selection.location === location}
            onClick={() => setSelection((current) => ({ ...current, location: current.location === location ? null : location, severity: current.location === location ? null : current.severity }))}>{t.location[location]}</button>)}
        </div>
      </section>
      <div className="medical-options">
        <section className="medical-card" aria-labelledby="medical-severity-title">
          <h2 id="medical-severity-title">{t.severity}</h2>
          <div className="medical-severity-options">
            {severities.map((severity) => <button key={severity} type="button" data-gaze-id={`medical-severity-${severity}`}
              className={`medical-button medical-severity medical-severity--${severity}${selection.severity === severity ? ' medical-button--selected' : ''}`}
              aria-pressed={selection.severity === severity} disabled={!selection.location}
              onClick={() => setSelection((current) => ({ ...current, severity: current.severity === severity ? null : severity }))}>{t.severityLabel[severity]}</button>)}
          </div>
        </section>
        <section className="medical-card" aria-labelledby="medical-requests-title">
          <div className="medical-requests-heading">
            <h2 id="medical-requests-title">{otherPhrases ? t.symptoms : t.requests}</h2>
            <button type="button" className="medical-button" data-gaze-id="medical-phrase-page"
              onClick={() => setOtherPhrases(!otherPhrases)}>{otherPhrases ? t.requests : t.symptoms}</button>
          </div>
          <div className="medical-request-options">
            {shownRequests.map((request) => <button key={request} type="button" data-gaze-id={`medical-request-${request}`}
              className={`medical-button medical-request${selection.request === request ? ' medical-button--selected' : ''}`}
              aria-pressed={selection.request === request}
              onClick={() => setSelection((current) => ({ ...current, request: current.request === request ? null : request }))}>{t.requestLabel[request]}</button>)}
          </div>
        </section>
      </div>
    </div>
    <section className="medical-review" aria-label={t.review}>
      <div className="medical-review__copy"><span>{t.review}</span><strong aria-live="polite">{message || t.reviewEmpty}</strong></div>
      <button type="button" data-gaze-id="medical-clear" className="medical-button medical-button--clear" disabled={!message} onClick={() => setSelection(emptySelection)}>{t.clear}</button>
      <button type="button" data-gaze-id="medical-speak" className="medical-button medical-button--speak" disabled={!message} onClick={() => onSpeak(message, language)}>{t.speak}</button>
    </section>
  </section>;
}

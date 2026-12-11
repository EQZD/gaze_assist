import type { Language } from '../../../electron/contracts';

export const locations = ['head', 'chest', 'stomach', 'back', 'left-arm', 'right-arm', 'left-leg', 'right-leg'] as const;
export type PainLocation = typeof locations[number];
export const severities = ['mild', 'moderate', 'severe'] as const;
export type PainSeverity = typeof severities[number];
export const requests = ['reposition', 'sit-up', 'nurse', 'doctor', 'water', 'nausea', 'dizzy', 'breathing'] as const;
export type PatientRequest = typeof requests[number];

export interface MedicalSelection {
  location: PainLocation | null;
  severity: PainSeverity | null;
  request: PatientRequest | null;
}

export interface MedicalLabels {
  title: string;
  instruction: string;
  back: string;
  body: string;
  pain: string;
  severity: string;
  requests: string;
  symptoms: string;
  review: string;
  reviewEmpty: string;
  speak: string;
  clear: string;
  location: Record<PainLocation, string>;
  severityLabel: Record<PainSeverity, string>;
  requestLabel: Record<PatientRequest, string>;
  painSentence: Record<PainLocation, string>;
  severitySentence: Record<PainSeverity, string>;
  requestSentence: Record<PatientRequest, string>;
}

export const medicalLabels: Record<Language, MedicalLabels> = {
  EN: {
    title: 'Medical needs', instruction: 'Choose where it hurts and what you need.', back: 'Back', body: 'Body', pain: 'Where does it hurt?', severity: 'How strong is the pain?', requests: 'Requests', symptoms: 'Other phrases', review: 'Message to speak', reviewEmpty: 'Choose a body area or a phrase.', speak: 'Speak message', clear: 'Clear',
    location: { head: 'Head', chest: 'Chest', stomach: 'Stomach', back: 'Back', 'left-arm': 'Left arm', 'right-arm': 'Right arm', 'left-leg': 'Left leg', 'right-leg': 'Right leg' },
    severityLabel: { mild: 'Mild', moderate: 'Moderate', severe: 'Severe' },
    requestLabel: { reposition: 'Reposition me', 'sit-up': 'Help me sit up', nurse: 'Call a nurse', doctor: 'Call a doctor', water: 'I want water', nausea: 'I feel nauseous', dizzy: 'I feel dizzy', breathing: 'Hard to breathe' },
    painSentence: { head: 'My head hurts.', chest: 'My chest hurts.', stomach: 'My stomach hurts.', back: 'My back hurts.', 'left-arm': 'My left arm hurts.', 'right-arm': 'My right arm hurts.', 'left-leg': 'My left leg hurts.', 'right-leg': 'My right leg hurts.' },
    severitySentence: { mild: 'The pain is mild.', moderate: 'The pain is moderate.', severe: 'The pain is severe.' },
    requestSentence: { reposition: 'Please help me change position.', 'sit-up': 'Please help me sit up.', nurse: 'Please call a nurse.', doctor: 'Please call a doctor.', water: 'I would like some water.', nausea: 'I feel nauseous.', dizzy: 'I feel dizzy.', breathing: 'I am having trouble breathing.' },
  },
  RU: {
    title: 'Медицинская помощь', instruction: 'Укажите, где болит и какая помощь нужна.', back: 'Назад', body: 'Тело', pain: 'Где болит?', severity: 'Насколько сильная боль?', requests: 'Просьбы', symptoms: 'Другие фразы', review: 'Сообщение для озвучивания', reviewEmpty: 'Выберите область тела или фразу.', speak: 'Произнести', clear: 'Очистить',
    location: { head: 'Голова', chest: 'Грудь', stomach: 'Живот', back: 'Спина', 'left-arm': 'Левая рука', 'right-arm': 'Правая рука', 'left-leg': 'Левая нога', 'right-leg': 'Правая нога' },
    severityLabel: { mild: 'Слабая', moderate: 'Умеренная', severe: 'Сильная' },
    requestLabel: { reposition: 'Поменять положение', 'sit-up': 'Помочь сесть', nurse: 'Позвать медсестру', doctor: 'Позвать врача', water: 'Хочу воды', nausea: 'Меня тошнит', dizzy: 'Кружится голова', breathing: 'Трудно дышать' },
    painSentence: { head: 'У меня болит голова.', chest: 'У меня болит грудь.', stomach: 'У меня болит живот.', back: 'У меня болит спина.', 'left-arm': 'У меня болит левая рука.', 'right-arm': 'У меня болит правая рука.', 'left-leg': 'У меня болит левая нога.', 'right-leg': 'У меня болит правая нога.' },
    severitySentence: { mild: 'Боль слабая.', moderate: 'Боль умеренная.', severe: 'Боль сильная.' },
    requestSentence: { reposition: 'Пожалуйста, помогите мне поменять положение.', 'sit-up': 'Пожалуйста, помогите мне сесть.', nurse: 'Пожалуйста, позовите медсестру.', doctor: 'Пожалуйста, позовите врача.', water: 'Я хочу воды.', nausea: 'Меня тошнит.', dizzy: 'У меня кружится голова.', breathing: 'Мне трудно дышать.' },
  },
  KZ: {
    title: 'Медициналық көмек', instruction: 'Қай жеріңіз ауыратынын және қандай көмек керегін таңдаңыз.', back: 'Артқа', body: 'Дене', pain: 'Қай жеріңіз ауырады?', severity: 'Ауырсыну қаншалықты күшті?', requests: 'Өтініштер', symptoms: 'Басқа тіркестер', review: 'Айтылатын хабарлама', reviewEmpty: 'Дене бөлігін немесе тіркесті таңдаңыз.', speak: 'Айту', clear: 'Тазалау',
    location: { head: 'Бас', chest: 'Кеуде', stomach: 'Іш', back: 'Арқа', 'left-arm': 'Сол қол', 'right-arm': 'Оң қол', 'left-leg': 'Сол аяқ', 'right-leg': 'Оң аяқ' },
    severityLabel: { mild: 'Жеңіл', moderate: 'Орташа', severe: 'Қатты' },
    requestLabel: { reposition: 'Қалпымды өзгерту', 'sit-up': 'Отыруға көмектесу', nurse: 'Мейіргерді шақыру', doctor: 'Дәрігерді шақыру', water: 'Су ішкім келеді', nausea: 'Жүрегім айнып тұр', dizzy: 'Басым айналып тұр', breathing: 'Дем алуым қиын' },
    painSentence: { head: 'Басым ауырып тұр.', chest: 'Кеудем ауырып тұр.', stomach: 'Ішім ауырып тұр.', back: 'Арқам ауырып тұр.', 'left-arm': 'Сол қолым ауырып тұр.', 'right-arm': 'Оң қолым ауырып тұр.', 'left-leg': 'Сол аяғым ауырып тұр.', 'right-leg': 'Оң аяғым ауырып тұр.' },
    severitySentence: { mild: 'Ауырсыну жеңіл.', moderate: 'Ауырсыну орташа.', severe: 'Ауырсыну қатты.' },
    requestSentence: { reposition: 'Өтінемін, қалпымды өзгертуге көмектесіңіз.', 'sit-up': 'Өтінемін, отыруыма көмектесіңіз.', nurse: 'Өтінемін, мейіргерді шақырыңыз.', doctor: 'Өтінемін, дәрігерді шақырыңыз.', water: 'Су ішкім келеді.', nausea: 'Жүрегім айнып тұр.', dizzy: 'Басым айналып тұр.', breathing: 'Дем алуым қиын.' },
  },
};

export function composeMedicalMessage(selection: MedicalSelection, language: Language): string {
  const labels = medicalLabels[language];
  return [
    selection.location && labels.painSentence[selection.location],
    selection.location && selection.severity && labels.severitySentence[selection.severity],
    selection.request && labels.requestSentence[selection.request],
  ].filter(Boolean).join(' ');
}

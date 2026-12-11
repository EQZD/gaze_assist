import { useEffect, useRef, useState } from 'react';
import type { Language, ProfileList, ProfileUpdate } from '../../electron/contracts';
import { translate } from './locale';

const PAGE_SIZE = 3;

export default function Profiles({ language, list, onUpdate }: {
  language: Language;
  list: ProfileList;
  onUpdate: (value: ProfileUpdate) => void;
}) {
  const [name, setName] = useState('');
  const [page, setPage] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  const t = (key: string, ...values: (string | number)[]) => translate(language, key, ...values);
  const pages = Math.max(1, Math.ceil(list.profiles.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const shown = list.profiles.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const perform = async (operation: () => Promise<ProfileUpdate>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      onUpdate(await operation());
      setPendingDelete(null);
      setName('');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  const create = (event: React.FormEvent) => {
    event.preventDefault();
    let index = list.profiles.length + 1;
    while (list.profiles.some((profile) => profile.name === t('Профиль {0}', index))) index++;
    void perform(() => window.gaze.createProfile(name.trim() || t('Профиль {0}', index)));
  };

  return <section className="profile-screen">
    <h1 tabIndex={-1} ref={title}>{t('Профили')}</h1>
    <form onSubmit={create} className="profile-form">
      <input aria-label={t('Имя профиля')} placeholder={t('Имя профиля')} maxLength={36} value={name}
        onChange={(event) => setName(event.target.value)} />
      <button type="submit" data-gaze-id="profile-create" className="tool-button" disabled={busy || list.profiles.length >= 20}>
        {t('Создать профиль')}
      </button>
    </form>
    <ul className="profile-list">
      {shown.map((profile) => <li key={profile.id}>
        <span className="profile-name" title={profile.name}>{profile.id === 'default' ? t('Профиль по умолчанию') : profile.name}
          {profile.id === list.activeId && <small>{t('Активен')}</small>}</span>
        {pendingDelete === profile.id ? <>
          <button className="tool-button danger" type="button" data-gaze-id={`profile-confirm-${profile.id}`} disabled={busy}
            onClick={() => void perform(() => window.gaze.deleteProfile(profile.id))}>{t('Подтвердить удаление')}</button>
          <button className="tool-button" type="button" data-gaze-id={`profile-cancel-${profile.id}`} disabled={busy}
            onClick={() => setPendingDelete(null)}>{t('Отмена')}</button>
        </> : <>
          <button className="tool-button" type="button" data-gaze-id={`profile-switch-${profile.id}`} disabled={busy || profile.id === list.activeId}
            onClick={() => void perform(() => window.gaze.switchProfile(profile.id))}>{t('Переключиться')}</button>
          <button className="tool-button" type="button" data-gaze-id={`profile-delete-${profile.id}`} disabled={busy || list.profiles.length < 2}
            onClick={() => setPendingDelete(profile.id)}>{t('Удалить')}</button>
        </>}
      </li>)}
    </ul>
    {pages > 1 && <div className="profile-pages">
      <button className="tool-button" type="button" data-gaze-id="profile-previous" disabled={busy || currentPage === 0}
        onClick={() => { setPage(currentPage - 1); setPendingDelete(null); }}>←</button>
      <span>{currentPage + 1} / {pages}</span>
      <button className="tool-button" type="button" data-gaze-id="profile-next" disabled={busy || currentPage + 1 >= pages}
        onClick={() => { setPage(currentPage + 1); setPendingDelete(null); }}>→</button>
    </div>}
    {error && <p role="alert">{t('Не удалось изменить профили.')}</p>}
  </section>;
}

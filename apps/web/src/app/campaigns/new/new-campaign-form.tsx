'use client';

import { CAMPAIGN_DESCRIPTION_MAX, CampaignDetail } from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callGameApi, describeFailure } from '../../../lib/game-api';
import { saveStoryStart, type StoryStartChoice } from '../../../features/story/story-start';

const CHOICES: { id: StoryStartChoice; icon: string; title: string; text: string }[] = [
  {
    id: 'ai',
    icon: '✨',
    title: 'Create with AI',
    text: 'Give a theme and a tone; the AI writes a first draft for you to review.',
  },
  {
    id: 'upload',
    icon: '📁',
    title: 'Upload a story file',
    text: 'Fill in the template yourself or with any AI chat, then upload it.',
  },
  {
    id: 'blank',
    icon: '✎',
    title: 'Write it myself',
    text: 'Start with an empty outline and write it by hand.',
  },
];

/**
 * New campaign (UI_UX_SPEC.md route `/campaigns/new`). One Idempotency-Key per filled-in
 * form: a double click or a retry after a network error can never create two campaigns.
 * The key changes only when the content changes.
 *
 * How the story starts is chosen here once (owner request 2026-11-22): the Story page then
 * just carries it out (the AI starts writing straight away; it does not ask again).
 */
export function NewCampaignForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [choice, setChoice] = useState<StoryStartChoice | null>(null);
  const [theme, setTheme] = useState('');
  const [tone, setTone] = useState('');
  const [chapters, setChapters] = useState(4);
  const [levelRange, setLevelRange] = useState('1-5');
  const [players, setPlayers] = useState(4);
  const [ideas, setIdeas] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  const edit = (fn: () => void) => {
    fn();
    setIdemKey(crypto.randomUUID());
  };
  const needsTheme = choice === 'ai' && theme.trim().length < 2;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError('Give the campaign a name.');
      return;
    }
    if (needsTheme) {
      setError('Give the AI a theme (for example “Steampunk pirates”), or pick another start.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi('/api/campaigns', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
        body: JSON.stringify({ name, description }),
      });
      const created = CampaignDetail.parse((json as { data: unknown }).data);
      if (!choice) {
        router.push(`/campaigns/${created.id}`);
        return;
      }
      // The AI settings travel in this tab's session storage, not the address bar.
      if (choice === 'ai') {
        saveStoryStart(created.id, {
          theme: theme.trim(),
          tone: tone.trim(),
          chapters,
          levelRange: levelRange.trim() || '1-5',
          players,
          ideas: ideas.trim(),
        });
      }
      router.push(`/campaigns/${created.id}/story?start=${choice}`);
    } catch (err) {
      setError(describeFailure(err));
      setBusy(false);
    }
  }

  const label = busy
    ? 'Creating…'
    : choice === 'ai'
      ? '✨ Create campaign and write the story'
      : choice === 'upload'
        ? 'Create campaign and upload the story'
        : choice === 'blank'
          ? 'Create campaign and start writing'
          : 'Create campaign';

  return (
    <form className="form new-campaign" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="campaign-name">Campaign name</label>
        <input
          id="campaign-name"
          value={name}
          required
          onChange={(e) => edit(() => setName(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor="campaign-description">Short description (optional)</label>
        <textarea
          id="campaign-description"
          rows={3}
          value={description}
          onChange={(e) => edit(() => setDescription(e.target.value))}
          aria-describedby="campaign-description-hint"
        />
        <span id="campaign-description-hint" className="hint">
          Players can read this. Up to {CAMPAIGN_DESCRIPTION_MAX} characters — keep secrets out.
        </span>
      </div>

      <fieldset className="plain-fieldset stack">
        <legend>How do you want to start the story?</legend>
        <div className="story-start story-start-pick" role="radiogroup">
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={choice === c.id}
              className="story-start-card"
              data-picked={choice === c.id}
              onClick={() => setChoice(choice === c.id ? null : c.id)}
            >
              <span className="story-start-icon">{c.icon}</span>
              <strong>{c.title}</strong>
              <small>{c.text}</small>
            </button>
          ))}
        </div>
        {!choice && (
          <span className="hint">
            Optional — you can also skip this and start the story later from the Story page.
          </span>
        )}

        {choice === 'ai' && (
          <div className="stack new-campaign-ai">
            <div className="field-row">
              <label className="field">
                <span>Theme</span>
                <input
                  value={theme}
                  maxLength={200}
                  placeholder="e.g. Steampunk pirates"
                  onChange={(e) => setTheme(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Tone</span>
                <input
                  value={tone}
                  maxLength={400}
                  placeholder="e.g. swashbuckling, hopeful, a little spooky"
                  onChange={(e) => setTone(e.target.value)}
                />
              </label>
            </div>
            <div className="field-row">
              <label className="field">
                <span>Chapters</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={chapters}
                  onChange={(e) =>
                    setChapters(Math.max(1, Math.min(8, Number(e.target.value) || 1)))
                  }
                />
              </label>
              <label className="field">
                <span>Levels</span>
                <input
                  value={levelRange}
                  maxLength={40}
                  onChange={(e) => setLevelRange(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Players</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={players}
                  onChange={(e) =>
                    setPlayers(Math.max(1, Math.min(8, Number(e.target.value) || 1)))
                  }
                />
              </label>
            </div>
            <label className="field">
              <span>Your ideas (optional)</span>
              <textarea
                rows={3}
                value={ideas}
                maxLength={2000}
                onChange={(e) => setIdeas(e.target.value)}
              />
            </label>
            <span className="hint">
              After the campaign is created the AI starts writing at once (about a minute). You
              review the draft before anything is saved. Only the theme, tone and your ideas are
              sent to the AI service.
            </span>
          </div>
        )}
        {choice === 'upload' && (
          <span className="hint">
            The Story page opens with the template to download and the upload button.
          </span>
        )}
        {choice === 'blank' && (
          <span className="hint">The Story page opens with an empty outline to fill in.</span>
        )}
      </fieldset>

      <button type="submit" className="primary" disabled={busy}>
        {label}
      </button>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p className="hint">
        New campaigns start as a draft. You can activate it when you are ready.
      </p>
    </form>
  );
}

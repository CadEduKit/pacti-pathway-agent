import { useState } from 'react';
import { z } from 'zod';
import specialties from '../shared/specialties.json';

type Specialty = keyof typeof specialties;

const specialtyIds = ['hvac', 'energy', 'healthcare-support'] as const;
const text = z.string().min(1).max(1000);
const resultSchema = z.object({
  version: z.literal(1),
  mode: z.literal('live-nebius'),
  specialty: z.enum(specialtyIds).optional(),
  model: text,
  generatedAt: text,
  latencyMs: z.number().nonnegative(),
  tokens: z.object({ input: z.number(), output: z.number(), total: z.number() }).nullable(),
  dataMode: text,
  disclaimer: text,
  unknowns: z.array(text),
  sources: z.array(z.object({ id: text, title: text, url: z.string().url(), reviewedOn: text, scope: text })),
  plan: z.object({
    summary: text,
    fitReasons: z.array(text),
    mentorQuestions: z.array(text),
    weeks: z.array(z.object({ week: z.number().int().min(1).max(4), action: text, sourceIds: z.array(text) })).length(4),
  }),
});

type Result = z.infer<typeof resultSchema>;
const onetUrl = 'https://www.onetonline.org/link/summary/';

function parseResult(value: unknown, specialty: Specialty): Result {
  const result = resultSchema.parse(value);
  const allowedSources = new Map<string, string>(specialties[specialty].roles.map(role => [role.id, onetUrl + role.code]));
  if ((result.specialty ?? 'hvac') !== specialty
    || result.sources.length !== allowedSources.size
    || new Set(result.sources.map(source => source.id)).size !== allowedSources.size
    || result.sources.some(source => allowedSources.get(source.id) !== source.url)
    || result.plan.weeks.some(week => week.sourceIds.some(id => !allowedSources.has(id)))) {
    throw new Error('Plan does not match this specialty.');
  }
  return result;
}

function restore(specialty: Specialty, key: string): Result | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parseResult(JSON.parse(raw), specialty) : null;
  } catch {
    return null;
  }
}

export default function SpecialtyDemo() {
  const [specialty, setSpecialty] = useState<Specialty>('hvac');
  return (
    <section className="hvac-demo" aria-labelledby="specialty-title">
      <p className="eyebrow">NVIDIA NEMOTRON VIA NEBIUS</p>
      <h2 id="specialty-title">Explore a career specialty</h2>
      <label htmlFor="career-specialty">Choose a specialty</label>
      <select
        id="career-specialty"
        className="specialty-select"
        value={specialty}
        onChange={event => setSpecialty(event.target.value as Specialty)}
      >
        {specialtyIds.map(id => <option key={id} value={id}>{specialties[id].title}</option>)}
      </select>
      <SpecialtyPlan key={specialty} specialty={specialty} />
    </section>
  );
}

function SpecialtyPlan({ specialty }: { specialty: Specialty }) {
  const definition = specialties[specialty];
  const storageKey = `pacti-${specialty}-plan-v1`;
  const [result, setResult] = useState<Result | null>(() => restore(specialty, storageKey));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function generate() {
    setBusy(true);
    setStatus('Generating a new plan with NVIDIA through Nebius…');
    try {
      const response = await fetch(`/api/${specialty}-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(55000),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Generation failed.');
      setResult(parseResult(payload, specialty));
      setStatus('New plan generated. Review it with a mentor before acting.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Generation failed.');
    } finally {
      setBusy(false);
    }
  }

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(result));
      setStatus('Plan saved in this browser. It will reload when you return.');
    } catch {
      setStatus('The browser could not save this plan.');
    }
  }

  return <>
    <p>Follow {definition.candidate.name}, a fictional participant. Occupation descriptions come from O*NET. Check local programs and openings before acting.</p>
    {specialty === 'healthcare-support' && <p>Career and training guidance only.</p>}
    {'firstStep' in definition && <>
      <h3>Roles to explore</h3>
      <ul className="specialty-roles">
        {definition.roles.map(role => (
          <li key={role.id}>
            <a href={onetUrl + role.code} target="_blank" rel="noreferrer">{role.title}</a>
            <p>{role.evidence}</p>
          </li>
        ))}
      </ul>
      <p><strong>First step</strong> {definition.firstStep}</p>
    </>}
    <button disabled={busy} onClick={generate}>
      {busy ? 'Generating…' : `Generate ${definition.title} plan with NVIDIA`}
    </button>
    <p role="status">{status}</p>
    {result && <div className="plan-result">
      <p className="pill">NVIDIA result · {result.model} · {Math.round(result.latencyMs / 1000)}s · {result.tokens ? `${result.tokens.total} tokens` : 'Token usage unavailable'}</p>
      <p>Generated {new Date(result.generatedAt).toLocaleString()}. {result.dataMode}</p>
      <h3>Why explore {definition.title}?</h3>
      <p>{result.plan.summary}</p>
      <ul>{result.plan.fitReasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
      <h3>Four-week action plan</h3>
      <ol>{result.plan.weeks.map(week => (
        <li key={week.week}>
          <strong>Week {week.week}</strong> {week.action}
          {week.sourceIds.map(id => {
            const source = result.sources.find(item => item.id === id);
            return source && <a key={id} href={source.url} target="_blank" rel="noreferrer"> [{source.title}]</a>;
          })}
        </li>
      ))}</ol>
      <h3>Mentor handoff</h3>
      <ul>{result.plan.mentorQuestions.map((question, index) => <li key={index}>{question}</li>)}</ul>
      <h3>Still needs verification</h3>
      <ul>{result.unknowns.map(question => <li key={question}>{question}</li>)}</ul>
      <h3>Evidence</h3>
      {result.sources.map(source => (
        <p key={source.id}>
          <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a> · Reviewed {source.reviewedOn}. {source.scope}
        </p>
      ))}
      <p>{result.disclaimer}</p>
      <button onClick={save}>Save plan in this browser</button>
    </div>}
  </>;
}

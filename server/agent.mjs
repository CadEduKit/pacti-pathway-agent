import specialties from '../shared/specialties.json' with { type: 'json' };

const unknowns = [
  'Current local training availability',
  'Provider entry requirements',
  'Tuition and funding',
  'Transport and schedule',
  'Employer openings',
];
const scope = 'Occupation overview only. Does not verify local programs, wages, vacancies, or eligibility.';
const onetUrl = 'https://www.onetonline.org/link/summary/';
const prompts = {
  hvac: 'Use the HVAC source only for occupation facts it supports.',
  energy: 'Keep the plan focused on careers and training. Do not give instructions for live electrical work, rooftop work, climbing turbines, or working on equipment.',
  'healthcare-support': 'Keep the plan focused on careers and training. Do not provide medical advice, patient-specific guidance, treatment recommendations, or clinical procedures.',
};

function getContext(specialty) {
  if (!Object.hasOwn(specialties, specialty)) throw new Error('UNKNOWN_SPECIALTY');
  const definition = specialties[specialty];
  const sources = definition.roles.map(role => ({
    id: role.id,
    title: role.sourceTitle,
    url: onetUrl + role.code,
    reviewedOn: role.reviewedOn,
    evidence: role.evidence,
    scope,
  }));
  return { candidate: definition.candidate, pathway: definition.pathway, sources, unknowns };
}

export const context = getContext('hvac');
export const sources = context.sources;

const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 1000;
const strings = value => Array.isArray(value) && value.length >= 1 && value.length <= 6 && value.every(text);

export function validatePlan(plan, allowedSources = sources) {
  if (!plan || !text(plan.summary) || !strings(plan.fitReasons) || !strings(plan.mentorQuestions)
    || !Array.isArray(plan.weeks) || plan.weeks.length !== 4) {
    throw new Error('Invalid model plan');
  }

  const allowedIds = new Set(allowedSources.map(source => source.id));
  const weeks = plan.weeks.map((week, index) => {
    if (!week || week.week !== index + 1 || !text(week.action) || !Array.isArray(week.sourceIds)
      || week.sourceIds.length > allowedIds.size || !week.sourceIds.every(id => allowedIds.has(id))
      || new Set(week.sourceIds).size !== week.sourceIds.length) {
      throw new Error('Invalid model plan');
    }
    return { week: week.week, action: week.action, sourceIds: week.sourceIds };
  });
  return { summary: plan.summary, fitReasons: plan.fitReasons, weeks, mentorQuestions: plan.mentorQuestions };
}

export async function generatePlan({ env = process.env, fetchImpl = fetch, now = Date.now, specialty = 'hvac' } = {}) {
  const selected = getContext(specialty);
  const definition = specialties[specialty];
  if (!env.NEBIUS_API_KEY || !env.NEBIUS_MODEL) throw new Error('NEBIUS_NOT_CONFIGURED');
  if (!/^nvidia\/[a-z0-9._-]*nemotron[a-z0-9._-]*$/i.test(env.NEBIUS_MODEL)) throw new Error('NEBIUS_MODEL_INVALID');
  const base = new URL(env.NEBIUS_BASE_URL || 'https://api.tokenfactory.nebius.com/v1/');
  if (base.protocol !== 'https:' || !/^api\.tokenfactory(?:\.[a-z0-9-]+)?\.nebius\.com$/.test(base.hostname)
    || base.username || base.password || base.port || base.pathname !== '/v1/' || base.search || base.hash) {
    throw new Error('NEBIUS_ENDPOINT_INVALID');
  }

  const outputShape = {
    summary: 'string',
    fitReasons: ['string'],
    weeks: [1, 2, 3, 4].map(week => ({ week, action: 'string', sourceIds: ['relevant supplied source ID, or use an empty array'] })),
    mentorQuestions: ['string'],
  };
  const start = now();
  const response = await fetchImpl(new URL('chat/completions', base), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
    headers: { Authorization: `Bearer ${env.NEBIUS_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env.NEBIUS_MODEL,
      temperature: 0.2,
      max_tokens: 1800,
      messages: [
        {
          role: 'system',
          content: [
            'Create a non-binding four-week career exploration plan for a synthetic participant. Return only valid JSON matching the supplied shape.',
            'Use only the supplied evidence for factual occupation claims and refer to roles by their supplied names. Sources are reference snapshots.',
            'Never invent providers, vacancies, wages, credentials, admissions, or guarantees. Treat unknowns as questions for the mentor.',
            'Fit is a hypothesis based on expressed interests. Each action must be safe exploration or a verification step.',
            'Use only the supplied source IDs. Cite only sources that support the associated action. Use an empty array for original planning suggestions.',
            prompts[specialty],
          ].join(' '),
        },
        {
          role: 'user',
          content: JSON.stringify({
            context: selected,
            roles: definition.roles.map(role => ({ title: role.title, sourceId: role.id })),
            firstStep: definition.firstStep,
            outputShape,
          }),
        },
      ],
    }),
  });
  if (!response.ok) throw new Error('NEBIUS_REQUEST_FAILED');
  const raw = await response.text();
  if (raw.length > 100000) throw new Error('NEBIUS_RESPONSE_INVALID');
  const result = JSON.parse(raw);
  const plan = validatePlan(JSON.parse(result.choices?.[0]?.message?.content), selected.sources);
  const usage = result.usage;
  const tokens = usage && ['prompt_tokens', 'completion_tokens', 'total_tokens']
    .every(key => Number.isInteger(usage[key]) && usage[key] >= 0)
    ? { input: usage.prompt_tokens, output: usage.completion_tokens, total: usage.total_tokens }
    : null;
  return {
    version: 1,
    mode: 'live-nebius',
    ...(specialty === 'hvac' ? {} : { specialty }),
    model: env.NEBIUS_MODEL,
    generatedAt: new Date().toISOString(),
    latencyMs: now() - start,
    tokens,
    cost: 'Not calculated; check Nebius billing.',
    dataMode: 'Synthetic participant; reviewed source snapshot; no live vacancies.',
    sources: selected.sources,
    unknowns: selected.unknowns,
    disclaimer: 'AI-generated exploration guidance. A mentor must verify claims and local requirements. No enrollment or application has been submitted.',
    plan,
  };
}

import express from 'express';

type AiDifficulty = 'Easy' | 'Moderate' | 'Challenging' | 'Very Hard';

function aiProviderConfig(): {
  apiKey: string;
  baseUrl: string;
  model: string;
} | null {
  const apiKey = process.env.AI_API_KEY?.trim();
  const baseUrlRaw = process.env.AI_BASE_URL?.trim();
  const model = process.env.AI_MODEL?.trim();
  if (!apiKey || !baseUrlRaw || !model) {
    return null;
  }
  try {
    const parsed = new URL(baseUrlRaw);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return {
      apiKey,
      baseUrl: baseUrlRaw.replace(/\/+$/, ''),
      model,
    };
  } catch {
    return null;
  }
}

function inferDifficultyFallback(
  distanceMeters: number,
  elevationGainMeters: number,
  maxGradePercent: number
): AiDifficulty {
  const km = distanceMeters / 1000;
  if (km >= 90 || elevationGainMeters >= 1600 || maxGradePercent >= 14) {
    return 'Very Hard';
  }
  if (km >= 50 || elevationGainMeters >= 850 || maxGradePercent >= 9.5) {
    return 'Challenging';
  }
  if (km >= 22 || elevationGainMeters >= 300 || maxGradePercent >= 5.5) {
    return 'Moderate';
  }
  return 'Easy';
}

function parseAiAnalysisContent(
  rawText: string,
  fallbackDifficulty: AiDifficulty,
  modelName: string
) {
  const cleaned = rawText.trim();
  const fencedMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonCandidate = fencedMatch ? fencedMatch[1].trim() : cleaned;
  const braceStart = jsonCandidate.indexOf('{');
  const braceEnd = jsonCandidate.lastIndexOf('}');

  if (braceStart !== -1 && braceEnd > braceStart) {
    try {
      const parsed = JSON.parse(
        jsonCandidate.slice(braceStart, braceEnd + 1)
      ) as Record<string, unknown>;
      const difficulty: AiDifficulty =
        parsed.difficulty === 'Easy' ||
        parsed.difficulty === 'Moderate' ||
        parsed.difficulty === 'Challenging' ||
        parsed.difficulty === 'Very Hard'
          ? parsed.difficulty
          : fallbackDifficulty;
      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 600)
          : '';
      const terrainNotes =
        typeof parsed.terrainNotes === 'string' && parsed.terrainNotes.trim()
          ? parsed.terrainNotes.trim().slice(0, 450)
          : '';
      const pacingTips = Array.isArray(parsed.pacingTips)
        ? parsed.pacingTips
            .filter(
              (item): item is string =>
                typeof item === 'string' && item.trim().length > 0
            )
            .map((item) => item.trim().slice(0, 220))
            .slice(0, 4)
        : [];

      if (summary) {
        return {
          difficulty,
          summary,
          terrainNotes:
            terrainNotes ||
            'Inspect the elevation profile for steeper gradient sections along the route.',
          pacingTips,
          model: modelName,
          analyzedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Fall through to prose extraction
    }
  }

  const plainText = cleaned.replace(/```[\s\S]*?```/g, '').trim();
  if (!plainText) {
    throw new Error('The AI provider returned an empty response.');
  }
  return {
    difficulty: fallbackDifficulty,
    summary: plainText.slice(0, 600),
    terrainNotes:
      'Review the elevation profile and climb markers before riding.',
    pacingTips: [] as string[],
    model: modelName,
    analyzedAt: new Date().toISOString(),
  };
}
interface ClimbInput {
  startMeters: number;
  lengthMeters: number;
  gainMeters: number;
  avgGradePercent: number;
  maxGradePercent: number;
}

interface SurfaceInput {
  pavedMeters: number;
  unpavedMeters: number;
  trailMeters: number;
  stepsMeters: number;
  unmatchedMeters: number;
}

function readMeasures<K extends string>(
  raw: unknown,
  keys: readonly K[]
): Record<K, number> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const value = obj[key];
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 2000000
    ) {
      return null;
    }
    out[key] = value;
  }
  return out;
}

function parseClimbs(raw: unknown): ClimbInput[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 8)
    .map((item) =>
      readMeasures(item, [
        'startMeters',
        'lengthMeters',
        'gainMeters',
        'avgGradePercent',
        'maxGradePercent',
      ] as const)
    )
    .filter((climb): climb is ClimbInput => climb !== null);
}

function parseSurface(raw: unknown): SurfaceInput | null {
  return readMeasures(raw, [
    'pavedMeters',
    'unpavedMeters',
    'trailMeters',
    'stepsMeters',
    'unmatchedMeters',
  ] as const);
}

export const aiRouter = express.Router();

aiRouter.get('/api/ai/status', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ enabled: Boolean(aiProviderConfig()) });
});

aiRouter.post('/api/ai/analyze-route', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const cfg = aiProviderConfig();
  if (!cfg) {
    res.status(404).json({ error: 'AI route analysis is not configured.' });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const routeName =
    typeof body.routeName === 'string' && body.routeName.trim()
      ? body.routeName.trim().slice(0, 120)
      : 'Saved Route';
  const travelMode = body.travelMode === 'DRIVING' ? 'DRIVING' : 'WALKING';
  const loopToStart = Boolean(body.loopToStart);
  const unitSystem = body.unitSystem === 'imperial' ? 'imperial' : 'metric';

  const distanceMeters = Number(body.distanceMeters);
  const elevationGainMeters = Number(body.elevationGainMeters);
  const elevationLossMeters = Number(body.elevationLossMeters);
  const minElevationMeters = Number(body.minElevationMeters);
  const maxElevationMeters = Number(body.maxElevationMeters);
  const maxGradePercent = Number(body.maxGradePercent);
  const avgGradePercent = Number(body.avgGradePercent);
  const waypointCount = Number(body.waypointCount);
  const directSegmentCount = Number(body.directSegmentCount ?? 0);

  if (
    !Number.isFinite(distanceMeters) ||
    distanceMeters <= 0 ||
    distanceMeters > 2000000 ||
    !Number.isFinite(elevationGainMeters) ||
    elevationGainMeters < 0 ||
    !Number.isFinite(elevationLossMeters) ||
    elevationLossMeters < 0 ||
    !Number.isFinite(minElevationMeters) ||
    !Number.isFinite(maxElevationMeters) ||
    !Number.isFinite(maxGradePercent) ||
    !Number.isFinite(avgGradePercent) ||
    !Number.isInteger(waypointCount) ||
    waypointCount < 2 ||
    waypointCount > 200 ||
    !Number.isInteger(directSegmentCount) ||
    directSegmentCount < 0 ||
    directSegmentCount > 200
  ) {
    res.status(400).json({ error: 'Invalid route metrics provided.' });
    return;
  }

  const waypointLabels = Array.isArray(body.waypointLabels)
    ? body.waypointLabels
        .filter(
          (l): l is string => typeof l === 'string' && l.trim().length > 0
        )
        .map((l) => l.trim().slice(0, 60))
        .slice(0, 20)
    : [];

  const climbs = parseClimbs(body.climbs);
  const surface = parseSurface(body.surface);
  const directMeters =
    typeof body.directMeters === 'number' &&
    Number.isFinite(body.directMeters) &&
    body.directMeters >= 0
      ? body.directMeters
      : null;

  const toUnitDist = (m: number) =>
    unitSystem === 'imperial'
      ? `${(m / 1609.344).toFixed(1)} mi`
      : `${(m / 1000).toFixed(1)} km`;
  const distText = toUnitDist(distanceMeters);
  const eleUnit = unitSystem === 'imperial' ? 'ft' : 'm';
  const toUnitEle = (m: number) =>
    unitSystem === 'imperial' ? Math.round(m * 3.28084) : Math.round(m);

  const surfaceParts = surface
    ? (
        [
          ['paved', surface.pavedMeters],
          ['gravel/dirt roads and tracks', surface.unpavedMeters],
          ['trails and footpaths', surface.trailMeters],
          ['steps', surface.stepsMeters],
          ['unknown', surface.unmatchedMeters],
        ] as const
      )
        .filter(([, meters]) => meters > 0)
        .map(
          ([label, meters]) =>
            `${label} ${label === 'steps' ? `${toUnitEle(meters)} ${eleUnit}` : toUnitDist(meters)}`
        )
    : [];
  const offRoadMeters =
    surface || directMeters !== null
      ? (surface ? surface.unpavedMeters + surface.trailMeters : 0) +
        (directMeters ?? 0)
      : null;

  const routeMetricsPrompt = [
    `Route name: ${routeName}`,
    `Routing profile: ${travelMode === 'WALKING' ? 'Walk / Path (includes trails/footpaths)' : 'Drive / Road'}`,
    `Route shape: ${loopToStart ? 'Loop returning to start' : 'Point-to-point'}`,
    `Distance: ${distText}`,
    `Elevation gain: +${toUnitEle(elevationGainMeters)} ${eleUnit}, loss: -${toUnitEle(elevationLossMeters)} ${eleUnit}`,
    `Elevation range: ${toUnitEle(minElevationMeters)} ${eleUnit} to ${toUnitEle(maxElevationMeters)} ${eleUnit}`,
    `Climbing grade: avg ${avgGradePercent.toFixed(1)}%, max ${maxGradePercent.toFixed(1)}%`,
    `Waypoints: ${waypointCount} total, ${directSegmentCount} direct straight-line off-road segment(s)`,
    waypointLabels.length > 0
      ? `Stop names: ${waypointLabels.join(' -> ')}`
      : null,
    climbs.length > 0
      ? `Main climbs: ${climbs
          .map(
            (c) =>
              `${toUnitDist(c.lengthMeters)} at ${c.avgGradePercent.toFixed(1)}% avg (max ${c.maxGradePercent.toFixed(1)}%), +${toUnitEle(c.gainMeters)} ${eleUnit}, starting at ${toUnitDist(c.startMeters)}`
          )
          .join('; ')}`
      : null,
    surfaceParts.length > 0
      ? `Surface of the routed sections (OpenStreetMap estimate): ${surfaceParts.join(', ')}`
      : null,
    directMeters !== null
      ? `Direct straight-line off-road segments: ${toUnitDist(directMeters)}`
      : null,
    offRoadMeters !== null
      ? `Off-road total: ${toUnitDist(offRoadMeters)} (${Math.round((offRoadMeters / distanceMeters) * 100)}% of the route)`
      : null,
  ]
    .filter(Boolean)
    .join('\n');

  const endpoint = cfg.baseUrl.endsWith('/chat/completions')
    ? cfg.baseUrl
    : `${cfg.baseUrl}/chat/completions`;
  // Models that think first spend max_tokens on thinking and return no
  // answer, so ask OpenRouter to skip thinking where the model allows it.
  const isOpenRouter = new URL(cfg.baseUrl).hostname === 'openrouter.ai';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
        'X-Title': 'VeloTrace',
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.3,
        max_tokens: 600,
        ...(isOpenRouter ? { reasoning: { enabled: false } } : {}),
        messages: [
          {
            role: 'system',
            content:
              'You are an experienced cycling route analyst. Given route telemetry, respond ONLY with valid JSON (no markdown fences if possible) matching this schema: {"difficulty":"Easy"|"Moderate"|"Challenging"|"Very Hard","summary":"2-3 concise sentences describing overall ride character, distance, and climbing load","terrainNotes":"1-2 sentences on gradient steepness, the main climbs, elevation spread, and the surface mix","pacingTips":["2 to 4 short actionable riding tips"]}. Be factual, practical, and grounded strictly in the provided data; do not invent details that are not in it, such as services, water stops or landmarks. Gravel/dirt roads, tracks, trails, footpaths and direct segments all count as off-road; with the Walk / Path profile, Google may also route along trails and footpaths. Check whether off-road riding is a significant part of the route (roughly 10% of the distance or 2 km or more), using the off-road total when it is given and otherwise the number of direct segments; do not analyze it any further. If it is significant, make one of the pacingTips a reminder to check the weather and rainfall in the days before the ride, because recent rain can leave those sections muddy. Only if the surface data lists steps, mention that the bike will need to be carried there.',
          },
          {
            role: 'user',
            content: routeMetricsPrompt,
          },
        ],
      }),
    });

    if (upstream.status === 429) {
      res.status(429).json({
        error:
          'The configured AI model is temporarily rate-limited. Please try again in a moment.',
      });
      return;
    }

    if (!upstream.ok) {
      const statusMsg =
        upstream.status === 401 || upstream.status === 403
          ? 'AI provider authentication failed. Verify AI_API_KEY and AI_MODEL.'
          : `AI provider returned status ${upstream.status}.`;
      res.status(502).json({ error: statusMsg });
      return;
    }

    const payload = (await upstream.json()) as {
      model?: string;
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
        };
      }>;
    };

    const rawContent = payload.choices?.[0]?.message?.content;
    const contentText =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent
              .map((part) => (typeof part?.text === 'string' ? part.text : ''))
              .join('')
          : '';

    const fallbackDifficulty = inferDifficultyFallback(
      distanceMeters,
      elevationGainMeters,
      maxGradePercent
    );
    const analysis = parseAiAnalysisContent(
      contentText,
      fallbackDifficulty,
      typeof payload.model === 'string' && payload.model.trim()
        ? payload.model.trim()
        : cfg.model
    );

    res.json({ analysis });
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    res.status(502).json({
      error: isAbort
        ? 'AI route analysis timed out. Please try again.'
        : 'Unable to reach the configured AI provider.',
    });
  } finally {
    clearTimeout(timer);
  }
});

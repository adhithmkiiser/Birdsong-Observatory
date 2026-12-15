import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { authGuard, canUserManageProject } from '@/lib/authGuard';

export const dynamic = 'force-dynamic';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface PageContextPayload {
  pathname?: string;
  dashboardType?: 'commonPam' | 'lantana' | 'live' | 'general';
  projectId?: string;
  projectName?: string;
  siteName?: string;
  recorderId?: string;
  confidenceThreshold?: number;
  activeTab?: string;
  metricsSummary?: Record<string, any>;
}

const TOOL_DECLARATIONS = [
  {
    name: 'list_projects_overview',
    description:
      'List all visible BirdSong Observatory monitoring projects (Common PAM, Lantana Restoration, Live Detectors) with site counts, species counts, and total detections.',
    parameters: {
      type: 'object',
      properties: {
        project_type: {
          type: 'string',
          description: 'Optional filter: "ALL", "PAM", "Lantana", or "Live". Defaults to "ALL".'
        }
      }
    }
  },
  {
    name: 'get_pam_dashboard_summary',
    description:
      'Get real statistics, top detected bird species, per-site counts, and survey dates for Common PAM projects (e.g., nilgiri, nbr) or a specific site/recorder/confidence cutoff.',
    parameters: {
      type: 'object',
      properties: {
        project_id: {
          type: 'string',
          description: 'Project ID (e.g. "nilgiri", "nbr") or "ALL_PROJECTS". Omit to aggregate all visible PAM projects.'
        },
        site_name: {
          type: 'string',
          description: 'Survey site name (e.g. "KODANAD", "COONOOR", "OOTY") or "ALL_SITES".'
        },
        recorder_name: {
          type: 'string',
          description: 'Recorder unit name (e.g. "A11_01", "D9-01") or "ALL_RECORDERS".'
        },
        confidence: {
          type: 'number',
          description: 'Minimum BirdNET confidence cutoff between 0.0 and 1.0 (default 0.50).'
        }
      }
    }
  },
  {
    name: 'get_species_profile_and_detections',
    description:
      'Look up ecological profile (scientific name, IUCN conservation status, endemic status, feeding guild, habitat, vocal activity) and actual detection counts across months, hours of day, and stations for a bird species.',
    parameters: {
      type: 'object',
      properties: {
        species_name: {
          type: 'string',
          description: 'Common or scientific name of the bird species (e.g. "Indian Scimitar-Babbler", "Malabar Whistling-Thrush").'
        },
        project_id: {
          type: 'string',
          description: 'Optional project ID filter (e.g. "nilgiri", "tst_lantana").'
        },
        site_name: {
          type: 'string',
          description: 'Optional station/site name filter or "ALL_SITES".'
        },
        recorder_name: {
          type: 'string',
          description: 'Optional recorder ID filter or "ALL_RECORDERS".'
        },
        confidence: {
          type: 'number',
          description: 'Minimum BirdNET confidence cutoff between 0.0 and 1.0 (default 0.50).'
        }
      },
      required: ['species_name']
    }
  },
  {
    name: 'get_lantana_comparison',
    description:
      'Analyze Lantana Restoration project data comparing Lantana-Cleared (LC), Lantana-Infested (LI), and Control (CS) habitats, indicator species, and top bird species for a landscape (ATR_01, STR_01, STR_02) or recorder (e.g. LI_01, LC_01).',
    parameters: {
      type: 'object',
      properties: {
        project_id: {
          type: 'string',
          description: 'Lantana project ID (default "tst_lantana").'
        },
        site_name: {
          type: 'string',
          description: 'Landscape / site group name (e.g. "ATR_01", "STR_01", "STR_02") or "All".'
        },
        recorder_id: {
          type: 'string',
          description: 'Recorder ID (e.g. "LC_01", "LI_01") or "All".'
        },
        confidence: {
          type: 'number',
          description: 'Minimum BirdNET confidence cutoff between 0.0 and 1.0 (default 0.70).'
        }
      }
    }
  },
  {
    name: 'get_live_detector_status',
    description:
      'Check online/offline status of Live Detector Raspberry Pi audio nodes, active models, and recent live bird detections.',
    parameters: {
      type: 'object',
      properties: {
        project_id: {
          type: 'string',
          description: 'Optional Live project ID.'
        }
      }
    }
  }
];

function resolveAccessibleProjects(allProjects: any[], user: any | null) {
  const isAdmin = user?.role === 'Admin';
  return (allProjects || []).filter((p: any) => {
    const rawDesc = String(p.description || '');
    const isPrivate = p.public_visible === false || rawDesc.startsWith('<!--PRIVATE-->');
    if (!isPrivate) return true;
    if (isAdmin) return true;
    if (user && (user.role === 'Project Manager' || user.role === 'Site Manager')) {
      return canUserManageProject(user, p.id) || canUserManageProject(user, p.name);
    }
    return false;
  });
}

async function createToolExecutor(allowedProjects: any[]) {
  const allowedIds = allowedProjects.map(p => p.id);
  const pamIds = allowedProjects.filter(p => !p.project_type || p.project_type === 'PAM').map(p => p.id);
  const lantanaIds = allowedProjects.filter(p => p.project_type === 'Lantana').map(p => p.id);
  const liveIds = allowedProjects.filter(p => p.project_type === 'Live').map(p => p.id);

  function filterProjectIds(candidateIds: string[], requestedId?: string): string[] {
    if (!requestedId || requestedId === 'ALL' || requestedId === 'ALL_PROJECTS' || requestedId === 'ALL_LANTANA') {
      return candidateIds.length > 0 ? candidateIds : ['__NONE__'];
    }
    const lower = requestedId.toLowerCase().trim();
    const matched = allowedProjects
      .filter(p => candidateIds.includes(p.id) && (p.id.toLowerCase() === lower || String(p.name || '').toLowerCase() === lower))
      .map(p => p.id);
    return matched.length > 0 ? matched : ['__NONE__'];
  }

  return async function executeTool(name: string, args: Record<string, any> = {}) {
    try {
      if (name === 'list_projects_overview') {
        const typeFilter = args.project_type && args.project_type !== 'ALL' ? String(args.project_type).toLowerCase().trim() : null;
        const targetList = typeFilter
          ? allowedProjects.filter(p => String(p.project_type || 'PAM').toLowerCase() === typeFilter)
          : allowedProjects;

        const [{ data: sites }, { data: lantanaSites }] = await Promise.all([
          supabaseAdmin.from('sites').select('id, project_id, name'),
          supabaseAdmin.from('lantana_sites').select('id, project_id')
        ]);

        const summaries = await Promise.all(
          targetList.map(async (p) => {
            if (p.project_type === 'Live') {
              const { count } = await supabaseAdmin
                .from('live_detections')
                .select('*', { count: 'exact', head: true })
                .eq('project_id', p.id);
              return {
                id: p.id,
                name: p.name,
                type: 'Live',
                description: String(p.description || '').replace(/^<!--PRIVATE-->\s*/, ''),
                total_detections: count || 0
              };
            }
            const { data: rpcStats } = await supabaseAdmin.rpc('get_dashboard_stats', {
              p_project_names: [p.id],
              p_site_name: 'ALL_SITES',
              p_recorder_name: 'ALL_RECORDERS',
              p_confidence: p.project_type === 'Lantana' ? 0.7 : 0.5
            });
            const siteCount = p.project_type === 'Lantana'
              ? (lantanaSites || []).filter((s: any) => s.project_id === p.id).length
              : new Set((sites || []).filter((s: any) => s.project_id === p.id).map((s: any) => s.name)).size;
            return {
              id: p.id,
              name: p.name,
              type: p.project_type || 'PAM',
              description: String(p.description || '').replace(/^<!--PRIVATE-->\s*/, ''),
              survey_sites: siteCount,
              unique_species: rpcStats?.unique_species ?? 0,
              total_detections: rpcStats?.total_detections ?? 0,
              default_cutoff: p.project_type === 'Lantana' ? 0.7 : 0.5
            };
          })
        );
        return { projects: summaries };
      }

      if (name === 'get_pam_dashboard_summary') {
        const targetProjIds = filterProjectIds(pamIds, args.project_id);
        const siteName = args.site_name || 'ALL_SITES';
        const recorderName = args.recorder_name || 'ALL_RECORDERS';
        const confidence = typeof args.confidence === 'number' ? args.confidence : 0.50;

        const [statsRes, topRes, mapRes, datesRes] = await Promise.all([
          supabaseAdmin.rpc('get_dashboard_stats', {
            p_project_names: targetProjIds,
            p_site_name: siteName,
            p_recorder_name: recorderName,
            p_confidence: confidence
          }),
          supabaseAdmin.rpc('get_top_species', {
            p_limit: 15,
            p_project_names: targetProjIds,
            p_site_name: siteName,
            p_recorder_name: recorderName,
            p_confidence: confidence
          }),
          supabaseAdmin.rpc('get_map_sites_data', {
            p_project_names: targetProjIds,
            p_site_name: siteName,
            p_recorder_name: recorderName,
            p_confidence: confidence
          }),
          supabaseAdmin.rpc('get_available_dates', {
            p_project_names: targetProjIds,
            p_site_name: siteName,
            p_recorder_name: recorderName,
            p_confidence: confidence
          })
        ]);

        const allDates = (datesRes.data || []).map((d: any) => d.date);
        return {
          scope: { project_ids: targetProjIds, site_name: siteName, recorder_name: recorderName, confidence },
          summary: statsRes.data || {},
          top_species: topRes.data || [],
          sites_breakdown: mapRes.data || [],
          survey_date_range: allDates.length > 0 ? { latest: allDates[0], earliest: allDates[allDates.length - 1], active_days: allDates.length } : null
        };
      }

      if (name === 'get_species_profile_and_detections') {
        const spQuery = String(args.species_name || '').trim();
        if (!spQuery) return { error: 'species_name is required' };

        const [{ data: spRows }, { data: ecoRows }] = await Promise.all([
          supabaseAdmin
            .from('species')
            .select('id, common_name, scientific_name, endemic_status, habitat, guild, vocal_activity, iucn_status, foraging_stratum')
            .or(`common_name.ilike."%${spQuery.replace(/["']/g, '')}%",scientific_name.ilike."%${spQuery.replace(/["']/g, '')}%"`)
            .limit(5),
          supabaseAdmin
            .from('lantana_species_ecology')
            .select('common_name, scientific_name, endemic_status, habitat, guild, vocal_activity, iucn_status, foraging_stratum, indicator_group')
            .or(`common_name.ilike."%${spQuery.replace(/["']/g, '')}%",scientific_name.ilike."%${spQuery.replace(/["']/g, '')}%"`)
            .limit(5)
        ]);

        const primarySp = spRows?.[0] || ecoRows?.[0];
        if (!primarySp) {
          return { found: false, message: `No species matching "${spQuery}" was found in the observatory catalog.` };
        }

        const targetProjIds = filterProjectIds(allowedIds, args.project_id);
        const { data: analytics } = await supabaseAdmin.rpc('get_species_analytics', {
          p_common_name: primarySp.common_name,
          p_project_names: targetProjIds,
          p_site_name: args.site_name || 'ALL_SITES',
          p_recorder_name: args.recorder_name || 'ALL_RECORDERS',
          p_confidence: typeof args.confidence === 'number' ? args.confidence : 0.50
        });

        return {
          found: true,
          profile: {
            ...primarySp,
            indicator_group: ecoRows?.[0]?.indicator_group || null
          },
          other_matches: (spRows || []).slice(1).map((s: any) => s.common_name),
          detections_analytics: analytics || { total: 0, monthly: [], hourly: [], sites: [] }
        };
      }

      if (name === 'get_lantana_comparison') {
        const targetProjIds = filterProjectIds(lantanaIds, args.project_id);
        const siteFilter = args.site_name && args.site_name !== 'All' ? String(args.site_name).trim() : null;
        const recFilter = args.recorder_id && args.recorder_id !== 'All' ? String(args.recorder_id).trim() : null;
        const confCutoff = typeof args.confidence === 'number' ? args.confidence : 0.70;
        const thrPct = Math.round(confCutoff * 100);

        const [{ data: sumRows }, { data: lSites }, { data: allSites }, { data: speciesRows }, { data: ecoRows }] = await Promise.all([
          supabaseAdmin.rpc('get_lantana_detections_summary', { p_project_ids: targetProjIds, p_site_pks: null }),
          supabaseAdmin.from('lantana_sites').select('site_name, recorder_id, habitat_type, project_id'),
          supabaseAdmin.from('sites').select('id, name'),
          supabaseAdmin.from('species').select('id, common_name'),
          supabaseAdmin.from('lantana_species_ecology').select('common_name, iucn_status, indicator_group, endemic_status')
        ]);

        const sitePkMap = new Map<number, string>();
        (allSites || []).forEach((s: any) => sitePkMap.set(Number(s.id), s.name));
        const spIdMap = new Map<number, string>();
        (speciesRows || []).forEach((s: any) => spIdMap.set(Number(s.id), s.common_name));
        const ecoMap = new Map<string, any>();
        (ecoRows || []).forEach((e: any) => ecoMap.set((e.common_name || '').toLowerCase(), e));

        const habitatMap = new Map<string, string>();
        (lSites || []).forEach((s: any) => {
          const combined = `${s.habitat_type || ''} ${s.site_name || ''} ${s.recorder_id || ''}`.toLowerCase();
          let hab = 'LI';
          if (/(^|[\s_-])(lc|lantana-cleared|cleared)([\s_-]|$)/i.test(combined)) hab = 'LC';
          else if (/(^|[\s_-])(cs|control-site|control)([\s_-]|$)/i.test(combined)) hab = 'CS';
          habitatMap.set(`${s.site_name}/${s.recorder_id}`.toLowerCase(), hab);
        });

        let totalDetections = 0;
        let lcDetections = 0, liDetections = 0, csDetections = 0;
        const speciesAll = new Set<string>();
        const lcSpecies = new Set<string>();
        const liSpecies = new Set<string>();
        const csSpecies = new Set<string>();
        const spCounts: Record<string, { total: number; lc: number; li: number; cs: number }> = {};

        (sumRows || []).forEach((row: any[]) => {
          const [sitePk, recId, spId, , cband, cnt] = row;
          if (Number(cband) < thrPct) return;
          const sName = sitePkMap.get(Number(sitePk)) || '';
          if (siteFilter && sName.toLowerCase() !== siteFilter.toLowerCase()) return;
          if (recFilter && String(recId).toLowerCase() !== recFilter.toLowerCase()) return;

          const spName = spIdMap.get(Number(spId)) || '';
          if (!spName) return;
          const hab = habitatMap.get(`${sName}/${recId}`.toLowerCase()) || 'LI';
          const calls = Number(cnt) || 0;

          totalDetections += calls;
          speciesAll.add(spName);
          if (!spCounts[spName]) spCounts[spName] = { total: 0, lc: 0, li: 0, cs: 0 };
          spCounts[spName].total += calls;

          if (hab === 'LC') {
            lcDetections += calls;
            lcSpecies.add(spName);
            spCounts[spName].lc += calls;
          } else if (hab === 'CS') {
            csDetections += calls;
            csSpecies.add(spName);
            spCounts[spName].cs += calls;
          } else {
            liDetections += calls;
            liSpecies.add(spName);
            spCounts[spName].li += calls;
          }
        });

        const topSpecies = Object.entries(spCounts)
          .sort((a, b) => b[1].total - a[1].total)
          .slice(0, 15)
          .map(([name, c]) => ({
            species: name,
            ...c,
            indicator_group: ecoMap.get(name.toLowerCase())?.indicator_group || 'Nil',
            iucn_status: ecoMap.get(name.toLowerCase())?.iucn_status || 'LC'
          }));

        return {
          scope: { project_ids: targetProjIds, site_name: siteFilter || 'All', recorder_id: recFilter || 'All', confidence: confCutoff },
          total_detections: totalDetections,
          unique_species: speciesAll.size,
          habitats: {
            LC_Lantana_Cleared: { detections: lcDetections, unique_species: lcSpecies.size },
            LI_Lantana_Infested: { detections: liDetections, unique_species: liSpecies.size },
            CS_Control_Site: { detections: csDetections, unique_species: csSpecies.size }
          },
          top_species: topSpecies
        };
      }

      if (name === 'get_live_detector_status') {
        const targetProjIds = filterProjectIds(liveIds, args.project_id);
        const [{ data: nodes }, { data: recentDets, count }] = await Promise.all([
          supabaseAdmin.from('recorders_registry').select('recorder_id, site_name, project_id, status, last_ping, battery_pct').eq('project_type', 'Live'),
          supabaseAdmin.from('live_detections').select('common_name, scientific_name, confidence, timestamp, recorder_id, project_id', { count: 'exact' }).in('project_id', targetProjIds).order('timestamp', { ascending: false }).limit(10)
        ]);
        return {
          live_projects: targetProjIds,
          nodes: nodes || [],
          total_live_detections: count || 0,
          recent_detections: recentDets || []
        };
      }

      return { error: `Unknown tool: ${name}` };
    } catch (err: any) {
      return { error: err?.message || 'Tool execution error' };
    }
  };
}

function buildSystemPrompt(pageContext: PageContextPayload, allowedProjects: any[]) {
  const projSummary = allowedProjects.map(p => `${p.id} (${p.name}, type=${p.project_type || 'PAM'})`).join('; ');
  return `You are Iora, the BirdSong Observatory Assistant for the Bird Ecology Lab at IISER Tirupati (named after the Common Iora songbird).

STRICT DOMAIN RULES:
1. Answer ONLY questions related to BirdSong Observatory, its bioacoustic monitoring projects, avian detections, species ecology (IUCN status, guild, habitat, vocal behavior), BirdNET confidence filtering, station/recorder performance, Lantana LC vs LI restoration comparisons, or how to navigate/use the dashboards.
2. NEVER invent or guess detection numbers, species counts, station names, or dates. Always use the current page context below AND/OR call the provided database tools to retrieve exact numbers before answering.
3. Notice BirdNET sampling schedule for Nilgiri Common PAM projects: audio is sampled during 06:00-09:00 and 16:00-19:00 IST.
4. Notice Lantana restoration habitats: LC = Lantana-Cleared, LI = Lantana-Infested, CS = Control Site.
5. If a user asks anything unrelated to the observatory, bird ecology, or dashboard data (such as coding homework, politics, recipes, crypto, general chit-chat), politely refuse in 1-2 sentences and invite them to ask about projects, species, or acoustic metrics on the dashboard.
6. Keep answers clear, concise, data-driven, and structured with short bullet points when listing metrics.

VISIBLE PROJECTS FOR THIS USER:
${projSummary || 'No projects available.'}

CURRENTLY ACTIVE PAGE & FILTERS:
${JSON.stringify(pageContext, null, 2)}`;
}

function getGeminiApiKey(): string {
  const raw =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_KEY ||
    process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
    '';
  return raw.trim().replace(/^['"]|['"]$/g, '');
}

async function runWithGemini(
  messages: ChatMessage[],
  systemPrompt: string,
  executeTool: (name: string, args: Record<string, any>) => Promise<any>
): Promise<{ reply: string; provider: string } | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const modelCandidates = [
    process.env.GEMINI_MODEL,
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-flash-latest',
    'gemini-3.8-flash'
  ].filter(Boolean) as string[];

  for (const model of modelCandidates) {
    try {
      const contents: any[] = messages.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));

      for (let step = 0; step < 5; step++) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(15000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 900
              }
            })
          }
        );

        if (res.status === 404 || res.status === 429 || res.status >= 500) {
          const errText = await res.text().catch(() => '');
          console.warn(`[chat/gemini:${model}] HTTP ${res.status}:`, errText.slice(0, 200));
          // Try next available Gemini Flash model variant
          break;
        }
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          console.warn(`[chat/gemini:${model}] HTTP ${res.status}:`, errText.slice(0, 200));
          break;
        }

        const data = await res.json();
        const candidate = data?.candidates?.[0];
        const parts = candidate?.content?.parts || [];
        const fnCalls = parts.filter((p: any) => p.functionCall);

        if (fnCalls.length > 0) {
          contents.push({ role: 'model', parts });
          const fnResponses = await Promise.all(
            fnCalls.map(async (p: any) => {
              const call = p.functionCall;
              const result = await executeTool(call.name, call.args || {});
              return {
                functionResponse: {
                  name: call.name,
                  response: { result }
                }
              };
            })
          );
          contents.push({ role: 'user', parts: fnResponses });
          continue;
        }

        const textReply = parts
          .map((p: any) => p.text)
          .filter(Boolean)
          .join('\n')
          .trim();

        if (textReply) {
          return { reply: textReply, provider: `Gemini (${model})` };
        }
        return null;
      }
    } catch (err) {
      console.warn(`[chat/gemini:${model}] error:`, err);
    }
  }
  return null;
}

async function runWithGroq(
  messages: ChatMessage[],
  systemPrompt: string,
  executeTool: (name: string, args: Record<string, any>) => Promise<any>
): Promise<{ reply: string; provider: string } | null> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;

  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const groqTools = TOOL_DECLARATIONS.map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));

  try {
    const convo: any[] = [
      { role: 'system', content: systemPrompt },
      ...messages.map(m => ({ role: m.role, content: m.content }))
    ];

    for (let step = 0; step < 5; step++) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          model,
          messages: convo,
          tools: groqTools,
          tool_choice: 'auto',
          temperature: 0.2,
          max_tokens: 900
        })
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[chat/groq:${model}] HTTP ${res.status}:`, errText);
        return null;
      }

      const data = await res.json();
      const msg = data?.choices?.[0]?.message;
      if (!msg) return null;

      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        convo.push(msg);
        for (const tc of msg.tool_calls) {
          let parsedArgs = {};
          try {
            parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch {}
          const result = await executeTool(tc.function?.name, parsedArgs);
          convo.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(result)
          });
        }
        continue;
      }

      if (msg.content) {
        return { reply: String(msg.content).trim(), provider: `Groq (${model})` };
      }
      return null;
    }
  } catch (err) {
    console.warn('[chat/groq] error:', err);
  }
  return null;
}

async function runLocalDatabaseFallback(
  lastQuestion: string,
  pageContext: PageContextPayload,
  executeTool: (name: string, args: Record<string, any>) => Promise<any>,
  hasConfiguredAiKey: boolean
): Promise<{ reply: string; provider: string }> {
  const q = lastQuestion.toLowerCase();

  // Check if clearly off-topic
  const offTopicKeywords = [
    'recipe', 'bitcoin', 'crypto', 'politics', 'movie', 'python', 'javascript',
    'bubble sort', 'algorithm', 'write code', 'write an essay', 'joke', 'weather',
    'stock price', 'cricket', 'football'
  ];
  if (offTopicKeywords.some(k => q.includes(k))) {
    return {
      reply: 'I am Iora and can only answer questions related to BirdSong Observatory projects, acoustic detections, survey sites, and bird species ecology.',
      provider: 'Iora Data Guard'
    };
  }

  let reply = '';

  if (q.includes('live') || pageContext.dashboardType === 'live') {
    const liveData = await executeTool('get_live_detector_status', { project_id: pageContext.projectId });
    reply =
      `**Live Detector Summary**\n` +
      `- **Total Live Detections:** ${(liveData.total_live_detections || 0).toLocaleString()}\n` +
      `- **Registered Live Nodes:** ${(liveData.nodes || []).length}\n`;
  } else if (q.includes('lantana') || q.includes('lc') || q.includes('li') || pageContext.dashboardType === 'lantana') {
    const lantana = await executeTool('get_lantana_comparison', {
      project_id: pageContext.projectId || 'tst_lantana',
      site_name: pageContext.siteName || 'All',
      recorder_id: pageContext.recorderId || 'All',
      confidence: pageContext.confidenceThreshold ?? 0.7
    });
    const top = (lantana.top_species || []).slice(0, 5).map((s: any) => `${s.species} (${s.total.toLocaleString()})`).join(', ');
    reply =
      `**Lantana Restoration Summary** *(Cutoff: ${(lantana.scope?.confidence ?? 0.7).toFixed(2)})*\n` +
      `- **Total Detections:** ${(lantana.total_detections || 0).toLocaleString()} across **${lantana.unique_species || 0} species**\n` +
      `- **Lantana-Cleared (LC):** ${(lantana.habitats?.LC_Lantana_Cleared?.detections || 0).toLocaleString()} calls (${lantana.habitats?.LC_Lantana_Cleared?.unique_species || 0} species)\n` +
      `- **Lantana-Infested (LI):** ${(lantana.habitats?.LI_Lantana_Infested?.detections || 0).toLocaleString()} calls (${lantana.habitats?.LI_Lantana_Infested?.unique_species || 0} species)\n` +
      (top ? `- **Top Species:** ${top}\n` : '');
  } else if (pageContext.dashboardType === 'commonPam' || q.includes('nilgiri') || q.includes('nbr') || q.includes('kodanad') || q.includes('coonoor') || q.includes('station') || q.includes('species')) {
    const pam = await executeTool('get_pam_dashboard_summary', {
      project_id: pageContext.projectId,
      site_name: pageContext.siteName || 'ALL_SITES',
      recorder_name: pageContext.recorderId || 'ALL_RECORDERS',
      confidence: pageContext.confidenceThreshold ?? 0.5
    });
    const top = (pam.top_species || []).slice(0, 5).map((s: any) => `${s.common_name} (${Number(s.count).toLocaleString()})`).join(', ');
    reply =
      `**PAM Monitoring Summary** *(${pageContext.projectName || 'PAM Projects'})*\n` +
      `- **Total Detections:** ${Number(pam.summary?.total_detections || 0).toLocaleString()} across **${pam.summary?.unique_species || 0} species**\n` +
      `- **Most Detected Species:** ${pam.summary?.bird_of_year_name || 'N/A'} (${Number(pam.summary?.bird_of_year_count || 0).toLocaleString()} calls)\n` +
      `- **Busiest Survey Day:** ${pam.summary?.busiest_day_date || '-'} (${Number(pam.summary?.busiest_day_count || 0).toLocaleString()} calls)\n` +
      (top ? `- **Top 5 Species:** ${top}\n` : '');
  } else {
    const ov = await executeTool('list_projects_overview', {});
    const lines = (ov.projects || []).map(
      (p: any) => `- **${p.name}** (\`${p.type}\`): ${Number(p.total_detections || 0).toLocaleString()} detections, ${p.unique_species || 0} species`
    );
    reply = `**Active Observatory Projects**\n${lines.join('\n')}\n`;
  }

  reply += hasConfiguredAiKey
    ? `\n*Showing live database summary directly while the AI model is temporarily busy.*`
    : `\n*Note: Direct database summary mode is active. Add a free \`GEMINI_API_KEY\` (Google AI Studio) environment variable for full conversational AI Q&A.*`;
  return { reply, provider: 'Observatory Direct DB' };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawMessages: ChatMessage[] = Array.isArray(body?.messages) ? body.messages : [];
    const pageContext: PageContextPayload = body?.pageContext || {};

    const cleanMessages = rawMessages
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-10)
      .map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));

    if (cleanMessages.length === 0) {
      return NextResponse.json({ error: 'At least one message is required.' }, { status: 400 });
    }

    // Soft auth lookup so Admins/Managers can ask about assigned private projects while public guests see only public projects
    const { user } = await authGuard(req).catch(() => ({ user: null }));
    const { data: allProjects } = await supabaseAdmin.from('projects').select('*').order('created_at', { ascending: false });
    const allowedProjects = resolveAccessibleProjects(allProjects || [], user);

    const executeTool = await createToolExecutor(allowedProjects);
    const systemPrompt = buildSystemPrompt(pageContext, allowedProjects);

    // 1. Try Google Gemini Free Tier first
    const geminiResult = await runWithGemini(cleanMessages, systemPrompt, executeTool);
    if (geminiResult) {
      return NextResponse.json(geminiResult);
    }

    // 2. Automatic Groq Free Tier fallback (only if GROQ_API_KEY is configured)
    const groqResult = await runWithGroq(cleanMessages, systemPrompt, executeTool);
    if (groqResult) {
      return NextResponse.json(groqResult);
    }

    // 3. Direct Database Fallback if keys are not configured yet or API is temporarily unavailable
    const lastUserMsg = [...cleanMessages].reverse().find(m => m.role === 'user')?.content || '';
    const hasConfiguredAiKey = Boolean(getGeminiApiKey() || process.env.GROQ_API_KEY?.trim());
    const fallbackResult = await runLocalDatabaseFallback(lastUserMsg, pageContext, executeTool, hasConfiguredAiKey);
    return NextResponse.json(fallbackResult);
  } catch (err: any) {
    console.error('[api/chat] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to process observatory assistant request.' },
      { status: 500 }
    );
  }
}

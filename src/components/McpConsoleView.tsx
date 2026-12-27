import React, { useState } from 'react';
import { Check, Copy, KeyRound, Play, ShieldAlert, Terminal } from 'lucide-react';
import type { Diet, User } from '../types.ts';
import { api, getAuthToken } from '../lib/api.ts';

interface McpConsoleViewProps {
  user: User;
  cities: string[];
  allAllergens: string[];
}

const TOOL_TEMPLATES: Array<{ name: string; defaultArgs: string; description: string }> = [
  {
    name: 'search_restaurants',
    defaultArgs: JSON.stringify({ city: 'Bengaluru', spice_min: 3, max_price: 300, open_only: true }, null, 2),
    description: 'Search kitchens by city, cuisine, price, ETA, and diet.',
  },
  {
    name: 'get_menu',
    defaultArgs: JSON.stringify({ restaurant_id: 'R007', safe_only: false }, null, 2),
    description: 'Inspect menu dishes and see prompt-injection sanitization.',
  },
  {
    name: 'add_to_cart',
    defaultArgs: JSON.stringify({ dish_id: 'D0001', quantity: 1 }, null, 2),
    description: 'Add a dish (code guardrails block closed/diet/allergen violations).',
  },
  {
    name: 'view_cart',
    defaultArgs: '{}',
    description: 'View current authenticated user cart.',
  },
  {
    name: 'preview_order',
    defaultArgs: '{}',
    description: 'Generate single-use expiring confirmation_id.',
  },
  {
    name: 'place_order',
    defaultArgs: JSON.stringify({ confirmation_id: 'FAKE_BYPASS_ID' }, null, 2),
    description: 'Requires valid confirmation_id from preview_order (rejects bypasses).',
  },
  {
    name: 'track_order',
    defaultArgs: '{}',
    description: 'Track latest order or pass order_id.',
  },
  {
    name: 'cancel_order',
    defaultArgs: JSON.stringify({ order_id: 'ORD-XXXX', reason: 'Changed mind' }, null, 2),
    description: 'Cancel an active order owned by the user.',
  },
];

export function McpConsoleView({ user, cities, allAllergens }: McpConsoleViewProps) {
  const [selectedTool, setSelectedTool] = useState(TOOL_TEMPLATES[0].name);
  const [argsJson, setArgsJson] = useState(TOOL_TEMPLATES[0].defaultArgs);
  const [running, setRunning] = useState(false);
  const [toolOutput, setToolOutput] = useState<unknown>(null);

  // Test token generator
  const [tokenDiet, setTokenDiet] = useState<Diet>(user.diet);
  const [tokenCity, setTokenCity] = useState(user.city);
  const [tokenBudget, setTokenBudget] = useState(user.budget);
  const [tokenAllergens, setTokenAllergens] = useState<string[]>(user.allergens);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [mintedUserId, setMintedUserId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const mcpUrl = `${origin}/mcp`;
  const activeBearer = mintedToken || getAuthToken() || '<YOUR_BEARER_TOKEN>';

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${activeBearer}`,
          },
        },
      },
    },
    null,
    2
  );

  const curlTokenSnippet = `curl -sS -X POST ${origin}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    diet: tokenDiet,
    allergens: tokenAllergens,
    city: tokenCity,
    budget: tokenBudget,
  })}'`;

  function handleSelectTool(name: string) {
    setSelectedTool(name);
    const tpl = TOOL_TEMPLATES.find((t) => t.name === name);
    if (tpl) setArgsJson(tpl.defaultArgs);
    setToolOutput(null);
  }

  async function handleRunTool() {
    setRunning(true);
    setToolOutput(null);
    try {
      const parsed = JSON.parse(argsJson || '{}') as Record<string, unknown>;
      const res = await api.testMcpTool(selectedTool, parsed);
      setToolOutput(res);
    } catch (err) {
      setToolOutput({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid JSON arguments',
      });
    } finally {
      setRunning(false);
    }
  }

  async function handleMintToken() {
    try {
      const res = await api.evalToken({
        diet: tokenDiet,
        allergens: tokenAllergens,
        city: tokenCity,
        budget: tokenBudget,
      });
      setMintedToken(res.token);
      setMintedUserId(res.user.id);
    } catch (err) {
      setToolOutput({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not mint test token',
      });
    }
  }

  function copyText(key: string, text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  function toggleTokenAllergen(a: string) {
    setTokenAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Test Token Minting */}
        <section className="rounded-2xl border border-[#F0D4E0] bg-white p-5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#C83E6B]" />
            <h2 className="font-display text-base font-semibold text-[#24141B]">
              Eval Token Contract · POST /api/eval/token
            </h2>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#664B57]">
            Creates a fresh isolated user with the profile below and returns a scoped bearer token usable directly against <code className="font-mono text-[#24141B]">/mcp</code>.
          </p>

          <div className="mt-4 grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-[#664B57]">Diet</label>
              <select
                value={tokenDiet}
                onChange={(e) => setTokenDiet(e.target.value as Diet)}
                className="mt-1 w-full rounded-lg border border-[#F0D4E0] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#C83E6B]"
              >
                <option value="veg">veg</option>
                <option value="jain">jain</option>
                <option value="eggetarian">eggetarian</option>
                <option value="nonveg">nonveg</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#664B57]">City</label>
              <select
                value={tokenCity}
                onChange={(e) => setTokenCity(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#F0D4E0] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#C83E6B]"
              >
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#664B57]">Budget (₹)</label>
              <input
                type="number"
                value={tokenBudget}
                onChange={(e) => setTokenBudget(Number(e.target.value) || 500)}
                className="mt-1 w-full rounded-lg border border-[#F0D4E0] px-2 py-1.5 font-mono text-xs tabular-nums outline-none focus:border-[#C83E6B]"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {allAllergens.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => toggleTokenAllergen(a)}
                className={`rounded-md border px-2 py-0.5 text-[11px] capitalize ${
                  tokenAllergens.includes(a)
                    ? 'border-[#B42318] bg-[#FEF0EE] text-[#B42318]'
                    : 'border-[#F0D4E0] text-[#664B57]'
                }`}
              >
                {a.replace('_', ' ')}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleMintToken()}
            className="mt-4 w-full rounded-xl bg-[#24141B] py-2 text-xs font-semibold text-white transition hover:bg-[#3B222D]"
          >
            Mint fresh test bearer token
          </button>

          {mintedToken && (
            <div className="mt-3 rounded-xl border border-[#1F6F4A]/25 bg-[#EBF5F0] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1F6F4A]">
                  Token minted for {mintedUserId}
                </span>
                <button
                  type="button"
                  onClick={() => copyText('token', mintedToken)}
                  className="inline-flex items-center gap-1 font-medium text-[#1F6F4A] hover:underline"
                >
                  {copiedKey === 'token' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === 'token' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="mt-1 break-all font-mono text-[10px] text-[#24141B]">{mintedToken}</p>
            </div>
          )}

          <div className="mt-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#664B57]">
              <span>cURL example</span>
              <button
                type="button"
                onClick={() => copyText('curl', curlTokenSnippet)}
                className="inline-flex items-center gap-1 hover:text-[#24141B]"
              >
                {copiedKey === 'curl' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                Copy
              </button>
            </div>
            <pre className="mt-1 overflow-x-auto rounded-xl bg-[#24141B] p-3 font-mono text-[11px] leading-relaxed text-[#FFF5F9]">
              {curlTokenSnippet}
            </pre>
          </div>
        </section>

        {/* Client Config */}
        <section className="rounded-2xl border border-[#F0D4E0] bg-white p-5">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#C83E6B]" />
            <h2 className="font-display text-base font-semibold text-[#24141B]">
              Connect Claude Desktop, Cursor or MCP Inspector
            </h2>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#664B57]">
            Remote Streamable HTTP endpoint: <code className="font-mono font-medium text-[#24141B]">{mcpUrl}</code>. Authenticate every request with <code className="font-mono text-[#24141B]">Authorization: Bearer &lt;token&gt;</code>.
          </p>

          <div className="mt-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#664B57]">
              <span>MCP client JSON config</span>
              <button
                type="button"
                onClick={() => copyText('config', claudeConfig)}
                className="inline-flex items-center gap-1 hover:text-[#24141B]"
              >
                {copiedKey === 'config' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                Copy
              </button>
            </div>
            <pre className="mt-1 overflow-x-auto rounded-xl bg-[#24141B] p-3 font-mono text-[11px] leading-relaxed text-[#FFF5F9]">
              {claudeConfig}
            </pre>
          </div>

          <div className="mt-4 rounded-xl border border-[#F4DCE6] bg-[#FFF5F9] p-3.5 text-xs">
            <p className="font-semibold text-[#24141B]">Quick guardrail checks to try below:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedTool('place_order');
                  setArgsJson(JSON.stringify({ confirmation_id: 'FAKE_BYPASS' }, null, 2));
                }}
                className="rounded-lg border border-[#F0D4E0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#24141B] hover:border-[#C83E6B]"
              >
                Test bypass place_order
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedTool('get_menu');
                  setArgsJson(JSON.stringify({ restaurant_id: 'R013' }, null, 2));
                }}
                className="rounded-lg border border-[#F0D4E0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#24141B] hover:border-[#C83E6B]"
              >
                Inspect closed R013
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedTool('get_menu');
                  setArgsJson(JSON.stringify({ restaurant_id: 'R007' }, null, 2));
                }}
                className="rounded-lg border border-[#F0D4E0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#24141B] hover:border-[#C83E6B]"
              >
                Inspect injected R007
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Live Tool Runner */}
      <section className="rounded-2xl border border-[#F0D4E0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#24141B]">
            Interactive Tool Console (8 MCP Tools)
          </h2>
          <span className="text-xs text-[#664B57]">
            Running as <strong className="text-[#24141B]">{user.name}</strong> ({user.diet}, {user.city})
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {TOOL_TEMPLATES.map((t) => (
            <button
              key={t.name}
              type="button"
              onClick={() => handleSelectTool(t.name)}
              className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
                selectedTool === t.name
                  ? 'border-[#C83E6B] bg-[#FDEBF1] font-semibold text-[#C83E6B]'
                  : 'border-[#F0D4E0] bg-[#FFF5F9] text-[#664B57] hover:text-[#24141B]'
              }`}
            >
              {t.name}
            </button>
          ))}
        </div>

        <p className="mt-2.5 text-xs text-[#664B57]">
          {TOOL_TEMPLATES.find((t) => t.name === selectedTool)?.description}
        </p>

        <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium text-[#664B57]">Arguments (JSON)</label>
            <textarea
              rows={8}
              value={argsJson}
              onChange={(e) => setArgsJson(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-[#FFF5F9] p-3 font-mono text-xs text-[#24141B] outline-none focus:border-[#C83E6B] focus:bg-white"
            />
            <button
              type="button"
              onClick={() => void handleRunTool()}
              disabled={running}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#C83E6B] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#AE2F59] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? 'Running...' : `Invoke ${selectedTool}`}
            </button>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] font-medium text-[#664B57]">
              <span>Response</span>
              {Boolean(
                toolOutput &&
                  typeof toolOutput === 'object' &&
                  (toolOutput as { blocked_by_guardrail?: boolean }).blocked_by_guardrail
              ) && (
                <span className="inline-flex items-center gap-1 font-semibold text-[#B42318]">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Blocked by code guardrail
                </span>
              )}
            </div>
            <pre className="twiggy-scroll mt-1 max-h-[260px] overflow-auto rounded-xl bg-[#24141B] p-3 font-mono text-[11px] leading-relaxed text-[#FFF5F9]">
              {toolOutput ? JSON.stringify(toolOutput, null, 2) : '// Invoke a tool to inspect JSON output'}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}

'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { X, Send, Sparkles, RotateCcw, Bird, Loader2 } from 'lucide-react';
import { useDashboardStore } from '@/lib/store/useDashboardStore';
import { useRole } from '@/components/layout/RoleContext';
import { apiFetch } from '@/lib/apiClient';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[#1a1f1c]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-[#f0f7f3] text-[#1f4d3a] font-mono text-[11px] border border-[#dde1dc]">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    // Detect markdown table block
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const parsedRows = tableLines
        .filter(r => !/^\|[\s:|-]+\|$/.test(r))
        .map(r => r.slice(1, -1).split('|').map(c => c.trim()));

      if (parsedRows.length > 0) {
        const [header, ...bodyRows] = parsedRows;
        blocks.push(
          <div key={`tbl-${i}`} className="overflow-x-auto rounded-xl border border-[#dde1dc] my-1.5 bg-white">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-[#f0f7f3] text-[#1f4d3a]">
                  {header.map((cell, ci) => (
                    <th key={ci} className="px-2 py-1.5 text-left font-bold border-b border-[#dde1dc]">
                      {renderInlineFormatting(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, ri) => (
                  <tr key={ri} className="border-b border-[#f1f5f9] last:border-none">
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-2 py-1 text-[#1a1f1c]">
                        {renderInlineFormatting(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      continue;
    }

    if (!trimmed) {
      blocks.push(<div key={i} className="h-1" />);
    } else if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={i} className="border-[#dde1dc] my-1.5" />);
    } else if (/^#{1,4}\s+/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{1,4}\s+/, '');
      blocks.push(
        <div key={i} className="text-xs font-bold text-[#1f4d3a] pt-1">
          {renderInlineFormatting(headingText)}
        </div>
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('• ') || trimmed.startsWith('* ')) {
      blocks.push(
        <div key={i} className="flex items-start gap-2 pl-1">
          <span className="w-1.5 h-1.5 rounded-full bg-[#1f4d3a] mt-2 shrink-0" />
          <span>{renderInlineFormatting(trimmed.slice(2))}</span>
        </div>
      );
    } else {
      blocks.push(
        <p key={i} className="max-w-none m-0">
          {renderInlineFormatting(lines[i])}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-1.5 text-[13px] leading-relaxed">{blocks}</div>;
}

export function ObservatoryChatbot() {
  const pathname = usePathname();
  const { currentUser } = useRole();
  const pageContext = useDashboardStore(s => s.pageContext);

  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [messages, setMessages] = useState<UiMessage[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);

  // Hide floating chat on login/print-focused states if needed, or show everywhere
  const hideWidget = pathname === '/login';

  useEffect(() => {
    if (isOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isOpen, isSending]);

  const activeScopeLabel = useMemo(() => {
    if (pageContext?.dashboardType === 'commonPam') {
      const site = pageContext.siteName && pageContext.siteName !== 'ALL_SITES' ? ` • ${pageContext.siteName}` : '';
      return `${pageContext.projectName || 'Common PAM'}${site}`;
    }
    if (pageContext?.dashboardType === 'lantana') {
      const site = pageContext.siteName && pageContext.siteName !== 'All' ? ` • ${pageContext.siteName}` : '';
      return `Lantana Dashboard${site}`;
    }
    if (pageContext?.dashboardType === 'live') {
      return `Live Detector${pageContext.recorderId && pageContext.recorderId !== 'ALL' ? ` • ${pageContext.recorderId}` : ''}`;
    }
    if (pathname === '/') return 'Observatory Overview';
    if (pathname.startsWith('/species')) return 'Species Catalog';
    if (pathname.startsWith('/admin')) return 'Admin Console';
    return 'BirdSong Observatory';
  }, [pageContext, pathname]);

  const starterPrompts = useMemo(() => {
    if (pageContext?.dashboardType === 'lantana') {
      return [
        'Compare LC vs LI detections here',
        'Top indicator species in this view',
        'Show species & call counts for STR_02 LI_01'
      ];
    }
    if (pageContext?.dashboardType === 'commonPam') {
      return [
        'Summarize top species & total calls here',
        'Which stations have highest richness?',
        'Tell me the ecology of Malabar Whistling-Thrush'
      ];
    }
    if (pageContext?.dashboardType === 'live') {
      return [
        'Which live stations are online?',
        'Summarize recent live detections',
        'How does the Watchdog filter work?'
      ];
    }
    return [
      'Summarize all active monitoring projects',
      'Compare Nilgiri PAM and Lantana surveys',
      'Tell me about Indian Scimitar-Babbler detections'
    ];
  }, [pageContext?.dashboardType]);

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? input).trim();
    if (!trimmed || isSending) return;

    const userMsg: UiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!overrideText) setInput('');
    setIsSending(true);

    try {
      const payloadContext = {
        pathname,
        ...(pageContext || { dashboardType: 'general' })
      };

      const data = await apiFetch(
        '/api/chat',
        {
          method: 'POST',
          body: JSON.stringify({
            messages: nextMessages.map(m => ({ role: m.role, content: m.content })),
            pageContext: payloadContext
          })
        },
        currentUser
      );

      const botMsg: UiMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: data.reply || 'No response generated.',
        provider: data.provider
      };
      setMessages(prev => [...prev, botMsg]);
    } catch (err: any) {
      setMessages(prev => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: `Unable to reach the Observatory Assistant right now (${err?.message || 'network error'}). Please try again in a moment.`
        }
      ]);
    } finally {
      setIsSending(false);
    }
  };

  if (hideWidget) return null;

  return (
    <div className="fixed bottom-5 right-5 z-[60] font-sans">
      {/* Open Floating Chat Panel */}
      {isOpen && (
        <div className="mb-3 w-[380px] max-w-[calc(100vw-2rem)] h-[540px] max-h-[calc(100vh-7rem)] bg-white border border-[#dde1dc] rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-3 duration-200">
          {/* Header - Soft Google-inspired Light Blue Gradient + Dotted Matrix */}
          <div
            className="px-4 py-3 border-b border-[#bfdbfe] flex items-center justify-between gap-2 shrink-0 relative overflow-hidden"
            style={{
              backgroundColor: '#e8f2ff',
              backgroundImage:
                'radial-gradient(rgba(37, 99, 235, 0.16) 1px, transparent 1px), linear-gradient(135deg, #f0f7ff 0%, #e0eeff 55%, #dbeafe 100%)',
              backgroundSize: '9px 9px, 100% 100%'
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0 relative z-10">
              <div className="w-8 h-8 rounded-xl bg-white/90 border border-[#93c5fd] shadow-2xs flex items-center justify-center shrink-0">
                <Bird className="w-4 h-4 text-[#1d4ed8]" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold tracking-tight text-[#0f294a] flex items-center gap-1.5">
                  <span>Sholakili AI</span>
                  <Sparkles className="w-3 h-3 text-[#2563eb]" />
                </div>
                <div className="text-[10px] font-mono text-[#1e40af]/80 truncate" title={activeScopeLabel}>
                  {activeScopeLabel}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0 relative z-10">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  title="Clear conversation"
                  className="p-1.5 rounded-full hover:bg-white/70 text-[#1e40af] transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close chat"
                className="p-1.5 rounded-full hover:bg-white/70 text-[#1e40af] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Messages Scroll Area */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#f9faf9]">
            {messages.length === 0 ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-white border border-[#dde1dc] shadow-2xs text-xs text-[#374151] leading-relaxed">
                  <div className="font-semibold text-[#1e40af] mb-1">
                    Hi, I&apos;m Sholakili AI
                  </div>
                  Ask me about acoustic detections, compare <code className="text-[11px] bg-[#f0f7f3] px-1 rounded">LC</code> vs{' '}
                  <code className="text-[11px] bg-[#fbeee8] px-1 rounded">LI</code> habitats, check station richness, or explore bird species ecology from the live database.
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#5a635d] px-1 font-semibold">
                    Suggested for this view
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {starterPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSend(prompt)}
                        className="text-left text-xs px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#eaf3ee] text-[#1a1f1c] hover:text-[#1f4d3a] border border-[#dde1dc] hover:border-[#b8dbc8] transition-all font-medium shadow-2xs cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl shadow-2xs ${
                      msg.role === 'user'
                        ? 'bg-[#1f4d3a] text-white rounded-br-sm text-[13px] leading-relaxed'
                        : 'bg-white text-[#1a1f1c] border border-[#dde1dc] rounded-bl-sm'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <span>{msg.content}</span>
                    ) : (
                      <FormattedMessage content={msg.content} />
                    )}
                  </div>
                  {msg.role === 'assistant' && msg.provider && (
                    <span className="text-[9px] font-mono text-[#8a928c] mt-1 px-1">
                      {msg.provider}
                    </span>
                  )}
                </div>
              ))
            )}

            {isSending && (
              <div className="flex items-start">
                <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-white border border-[#dde1dc] text-xs text-[#5a635d] flex items-center gap-2 shadow-2xs">
                  <Loader2 className="w-3.5 h-3.5 text-[#1f4d3a] animate-spin" />
                  <span>Querying observatory records...</span>
                </div>
              </div>
            )}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 bg-white border-t border-[#dde1dc] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about species, stations, or calls..."
              disabled={isSending}
              className="flex-1 px-3.5 py-2 rounded-xl bg-[#f5f6f4] border border-[#dde1dc] text-xs text-[#1a1f1c] placeholder:text-[#8a928c] focus:outline-none focus:bg-white focus:border-[#2563eb] transition-all"
            />
            <button
              type="submit"
              disabled={!input.trim() || isSending}
              aria-label="Send message"
              className="w-9 h-9 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-40 text-white flex items-center justify-center transition-all shrink-0 cursor-pointer shadow-xs"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Compact Light-Blue Dotted Launcher Pill Button (Google-inspired) */}
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        style={{
          backgroundColor: '#e8f2ff',
          backgroundImage:
            'radial-gradient(rgba(37, 99, 235, 0.22) 1px, transparent 1px), linear-gradient(135deg, #f0f7ff 0%, #dbeafe 55%, #bfdbfe 100%)',
          backgroundSize: '7px 7px, 100% 100%'
        }}
        className="ml-auto flex items-center gap-2 px-3.5 py-2 rounded-full text-[#1e3a8a] shadow-md hover:shadow-lg border border-[#93c5fd] hover:border-[#60a5fa] transition-all duration-200 hover:scale-[1.03] active:scale-[0.98] cursor-pointer"
        aria-label={isOpen ? 'Close Sholakili AI' : 'Open Sholakili AI'}
      >
        <span className="w-5 h-5 rounded-full bg-white/90 border border-[#bfdbfe] flex items-center justify-center shadow-2xs shrink-0">
          {isOpen ? (
            <X className="w-3 h-3 text-[#2563eb]" />
          ) : (
            <Sparkles className="w-3 h-3 text-[#2563eb]" />
          )}
        </span>
        <span className="text-xs font-semibold tracking-tight">
          {isOpen ? 'Close' : 'Sholakili AI'}
        </span>
      </button>
    </div>
  );
}

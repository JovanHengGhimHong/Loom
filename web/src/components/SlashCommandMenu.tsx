import { Sparkles, Terminal } from 'lucide-react';
import type { SkillInfo } from '../types';

export interface BuiltinSlashCommand {
  name: string;
  description: string;
  takesArg?: boolean;
}

export const BUILTIN_SLASH_COMMANDS: BuiltinSlashCommand[] = [
  { name: 'btw', description: 'Quick side-chat for short questions', takesArg: true },
  { name: 'fork', description: 'Fork thread from latest message', takesArg: true },
  { name: 'worktree', description: 'Fork thread into a new git worktree', takesArg: true },
  { name: 'clear', description: 'Start a fresh chat' },
  { name: 'usage', description: 'View subscription usage limits' },
  { name: 'mcp', description: 'Manage MCP servers & connectors' },
];

export type SlashMenuItem =
  | { kind: 'command'; command: BuiltinSlashCommand }
  | { kind: 'skill'; skill: SkillInfo };

function matchScore(name: string, description: string, q: string): number {
  if (!q) return 0;
  const n = name.toLowerCase();
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.includes(q)) return 2;
  if (description.toLowerCase().includes(q)) return 3;
  return -1;
}

export function getFilteredSlashItems(
  query: string,
  skills: SkillInfo[],
): SlashMenuItem[] {
  const q = query.trim().toLowerCase();
  const scored: { item: SlashMenuItem; score: number; group: number }[] = [];

  for (const cmd of BUILTIN_SLASH_COMMANDS) {
    const score = matchScore(cmd.name, cmd.description, q);
    if (score >= 0) {
      scored.push({ item: { kind: 'command', command: cmd }, score, group: 0 });
    }
  }

  for (const skill of skills) {
    const score = matchScore(skill.name, skill.description, q);
    if (score >= 0) {
      scored.push({
        item: { kind: 'skill', skill },
        score,
        group: skill.scope === 'project' ? 1 : 2,
      });
    }
  }

  if (q) {
    scored.sort((a, b) => a.score - b.score || a.group - b.group);
  }

  return scored.map((s) => s.item);
}

interface SlashCommandMenuProps {
  items: SlashMenuItem[];
  activeIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelect: (item: SlashMenuItem) => void;
}

export function SlashCommandMenu({
  items,
  activeIndex,
  onHoverIndex,
  onSelect,
}: SlashCommandMenuProps) {
  if (items.length === 0) return null;

  const commands = items.filter((i) => i.kind === 'command');
  const projectSkills = items.filter((i) => i.kind === 'skill' && i.skill.scope === 'project');
  const globalSkills = items.filter((i) => i.kind === 'skill' && i.skill.scope === 'global');

  let globalIdx = 0;

  const renderGroup = (title: string, groupItems: SlashMenuItem[]) => {
    if (groupItems.length === 0) return null;
    return (
      <div key={title}>
        <div className="model-section-hdr">{title}</div>
        {groupItems.map((item) => {
          const idx = globalIdx++;
          const isActive = idx === activeIndex;
          const label = item.kind === 'command' ? `/${item.command.name}` : `/${item.skill.name}`;
          const rawDesc =
            item.kind === 'command' ? item.command.description : item.skill.description;
          const desc = rawDesc.length > 100 ? `${rawDesc.slice(0, 97).trimEnd()}...` : rawDesc;
          const skillScope = item.kind === 'skill' ? item.skill.scope : null;
          const badge =
            skillScope === 'project' ? 'Project' : skillScope === 'global' ? 'Global' : null;

          return (
            <button
              key={`${item.kind}:${label}`}
              type="button"
              className={`slash-item ${isActive ? 'active' : ''}`}
              title={rawDesc}
              onMouseEnter={() => onHoverIndex(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
            >
              {item.kind === 'command' ? (
                <Terminal size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              ) : (
                <Sparkles size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              )}
              <span className="slash-item-name">{label}</span>
              {badge && skillScope && (
                <span className={`slash-badge ${skillScope}`}>{badge}</span>
              )}
              <span className="slash-item-desc">{desc}</span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="slash-menu-popover" role="listbox">
      {renderGroup('Commands', commands)}
      {renderGroup('Project Skills', projectSkills)}
      {renderGroup('Global Skills', globalSkills)}
    </div>
  );
}

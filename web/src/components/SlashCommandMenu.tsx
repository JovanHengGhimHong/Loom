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

export function getFilteredSlashItems(
  query: string,
  skills: SkillInfo[],
): SlashMenuItem[] {
  const q = query.trim().toLowerCase();
  const items: SlashMenuItem[] = [];

  for (const cmd of BUILTIN_SLASH_COMMANDS) {
    if (!q || cmd.name.includes(q) || cmd.description.toLowerCase().includes(q)) {
      items.push({ kind: 'command', command: cmd });
    }
  }

  for (const skill of skills) {
    if (
      !q ||
      skill.name.toLowerCase().includes(q) ||
      skill.description.toLowerCase().includes(q)
    ) {
      items.push({ kind: 'skill', skill });
    }
  }

  return items;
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
          const desc =
            item.kind === 'command' ? item.command.description : item.skill.description;
          const skillScope = item.kind === 'skill' ? item.skill.scope : null;
          const badge =
            skillScope === 'project' ? 'Project' : skillScope === 'global' ? 'Global' : null;

          return (
            <button
              key={`${item.kind}:${label}`}
              type="button"
              className={`slash-item ${isActive ? 'active' : ''}`}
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

import { MAX_ACTIVE_SKILLS_PER_CHAT } from '../../shared/skillParser';

export function getSkillSelectionStorageKey(userId: string): string {
  return `sostaai_skills_active_${userId}`;
}

export function loadUserActiveSkillIds(userId: string): string[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(getSkillSelectionStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
    ).slice(0, MAX_ACTIVE_SKILLS_PER_CHAT);
  } catch {
    return [];
  }
}

export function broadcastSkillsUpdated(selectedSkillIds?: string[]): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('sostaai:skills-updated', {
      detail: selectedSkillIds ? { selectedSkillIds } : undefined,
    })
  );
}

export function saveUserActiveSkillIds(
  userId: string,
  skillIds: string[],
  broadcast = true
): void {
  if (typeof window === 'undefined' || !userId) return;
  const cleaned = Array.from(
    new Set(skillIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
  ).slice(0, MAX_ACTIVE_SKILLS_PER_CHAT);
  try {
    window.localStorage.setItem(getSkillSelectionStorageKey(userId), JSON.stringify(cleaned));
  } catch {
    // Ignore storage quota errors
  }
  if (broadcast) {
    broadcastSkillsUpdated(cleaned);
  }
}

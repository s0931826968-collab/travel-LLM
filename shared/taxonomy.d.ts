export interface Item { id: string; label: string; icon?: string }
export const CATEGORIES: Item[];
export const AUDIENCES: Item[];
export const BUDGET_LEVELS: { id: string; label: string; rank: number }[];
export const SEASONS: { id: string; label: string; months: number[]; themes: string }[];
export function labelOf(list: Item[], id: string): string;
export function budgetRank(b: string): number;
export function seasonOfMonth(m: number): { id: string; label: string; months: number[]; themes: string } | undefined;

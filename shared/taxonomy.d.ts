export interface Item { id: string; label: string; icon?: string }
export const CATEGORIES: Item[];
export const AUDIENCES: Item[];
export const BUDGET_LEVELS: { id: string; label: string; rank: number }[];
export const SEASONS: { id: string; label: string; months: number[]; themes: string }[];
export function labelOf(list: Item[], id: string): string;
export function budgetRank(b: string): number;
export function seasonOfMonth(m: number): { id: string; label: string; months: number[]; themes: string } | undefined;
export interface Region { id: string; label: string; countries: string[] }
export interface Continent { id: string; label: string; icon: string; regions: Region[] }
export const CONTINENTS: Continent[];
export const REGIONS: (Region & { continent: string })[];
export function placeOf(country: string): { continent: Continent | null; region: (Region & { continent: string }) | null };
export function continentOf(country: string): string | null;
export function regionOf(country: string): string | null;
export function cityKey(city?: string): string;
export const TW_AREAS: { id: string; label: string; cities: string[] }[];
export function twAreaOf(city: string): { id: string; label: string; cities: string[] } | null;

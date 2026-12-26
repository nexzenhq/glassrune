import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names; when two set the same Tailwind property, the last wins. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

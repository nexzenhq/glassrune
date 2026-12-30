import type { ReactNode } from "react";

export const Card = ({ title, children }: { title: string; children: ReactNode }) => (
	<div className="grid h-full place-items-center overflow-auto p-6">
		<section className="grid w-full max-w-md gap-5 surface p-7 text-haze">
			<a href="/" className="flex items-center gap-2 font-bold text-frost">
				<img src="/favicon.svg" alt="" className="size-6" />
				Glassrune
			</a>
			<h1 className="text-2xl text-frost">{title}</h1>
			{children}
		</section>
	</div>
);

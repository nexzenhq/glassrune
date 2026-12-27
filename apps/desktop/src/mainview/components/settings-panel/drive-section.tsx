import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	cancelDriveConnect,
	connectDrive,
	disconnectDrive,
	linkDrive,
	listDriveFolders,
	syncDriveNow,
	unlinkDrive,
	type DriveFolder,
	type DriveLink,
	type DriveState,
} from "@/lib/ipc";
import { formatRelativeTime } from "@/lib/relative-time";
import { useDriveStore } from "@/stores/drive-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { Row } from "./row";

const NEW_FOLDER = "new";

export function DriveSection() {
	const state = useDriveStore((store) => store.state);
	const root = useWorkspaceStore((store) => store.root);
	if (!state) return null;
	const link = state.links.find((candidate) => candidate.root === root);

	return (
		<section className="mb-10">
			<h2 className="mb-3 text-[13px] font-medium text-[var(--text-muted)]">
				Google Drive
			</h2>
			<div className="-mx-4 divide-y divide-[var(--line-subtler)] overflow-hidden rounded-2xl border border-[var(--line-subtler)] bg-[var(--surface-card)]">
				<AccountRow state={state} />
				{state.account &&
					(link ? (
						<LinkedRow link={link} />
					) : root ? (
						<UnlinkedRow key={root} />
					) : (
						<Row title="This Folder" description="Open a folder to sync it.">
							{null}
						</Row>
					))}
				{link && link.conflicts.length > 0 && (
					<FileList title="Changed on both sides. The Drive version was saved as:">
						{link.conflicts.map((path) => (
							<li key={path}>{path}</li>
						))}
					</FileList>
				)}
				{link && link.problems.length > 0 && (
					<FileList title="Not synced">
						{link.problems.map(({ path, reason }) => (
							<li key={path}>
								{path}: {reason}
							</li>
						))}
					</FileList>
				)}
			</div>
		</section>
	);
}

function AccountRow({ state }: { state: DriveState }) {
	const { isAvailable, isConnecting, account, error } = state;
	const description = !isAvailable
		? "This build was made without a Google client id, so it cannot sync."
		: isConnecting
			? "Finish signing in with your browser."
			: (error ??
				account ??
				"Sync folders between your devices. Glassrune only sees files it creates.");

	return (
		<Row title="Account" description={<output>{description}</output>}>
			{isAvailable &&
				(isConnecting ? (
					<Button variant="outline" size="sm" onClick={() => void cancelDriveConnect()}>
						Cancel
					</Button>
				) : (
					<>
						{account && (
							<Button variant="text" size="sm" onClick={() => void disconnectDrive()}>
								Sign Out
							</Button>
						)}
						{/* Also the way back in when Google ends the session. */}
						<Button
							variant={account ? "outline" : "accent"}
							size="sm"
							onClick={() => void connectDrive()}
						>
							{account ? "Sign In Again" : "Sign In with Google"}
						</Button>
					</>
				))}
		</Row>
	);
}

function describeLink({ isSyncing, error, folderName, lastSyncedAt }: DriveLink) {
	if (isSyncing) return `Syncing with "${folderName}"…`;
	if (error) return error;
	const when = lastSyncedAt && formatRelativeTime(Math.floor(lastSyncedAt / 1000));
	return when
		? `Synced with "${folderName}" ${when}.`
		: `Waiting to sync with "${folderName}".`;
}

function LinkedRow({ link }: { link: DriveLink }) {
	return (
		<Row title="This Folder" description={<output>{describeLink(link)}</output>}>
			<Button variant="text" size="sm" onClick={() => void unlinkDrive()}>
				Stop Syncing
			</Button>
			<Button
				variant="outline"
				size="sm"
				disabled={link.isSyncing}
				onClick={() => void syncDriveNow()}
			>
				Sync Now
			</Button>
		</Row>
	);
}

function UnlinkedRow() {
	const [folders, setFolders] = useState<DriveFolder[]>([]);
	const [selected, setSelected] = useState(NEW_FOLDER);
	const [isLinking, setIsLinking] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const items = [
		{ value: NEW_FOLDER, label: "New folder in Drive" },
		...folders.map(({ id, name }) => ({ value: id, label: name })),
	];

	const attempt = async (run: () => Promise<void>) => {
		setError(null);
		try {
			await run();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const startSyncing = async () => {
		setIsLinking(true);
		await attempt(() => linkDrive(folders.find(({ id }) => id === selected) ?? null));
		setIsLinking(false);
	};

	return (
		<Row
			title="This Folder"
			description={
				error ??
				"Not synced. To sync with another device, pick the folder it already uses."
			}
		>
			<Select
				value={selected}
				items={items}
				onValueChange={(value) => setSelected(value ?? NEW_FOLDER)}
				onOpenChange={(isOpen) => {
					if (isOpen) void attempt(async () => setFolders(await listDriveFolders()));
				}}
			>
				<SelectTrigger aria-label="Folder in Google Drive">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{items.map(({ value, label }) => (
						<SelectItem key={value} value={value}>
							{label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			<Button
				variant="accent"
				size="sm"
				disabled={isLinking}
				onClick={() => void startSyncing()}
			>
				Start Syncing
			</Button>
		</Row>
	);
}

function FileList({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="px-4 py-3.5 text-[13px]">
			<div className="font-medium text-[var(--text-primary)]">{title}</div>
			<ul className="mt-1 max-h-40 overflow-y-auto text-[var(--text-muted)] select-text">
				{children}
			</ul>
		</div>
	);
}

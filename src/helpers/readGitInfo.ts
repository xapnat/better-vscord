import { FileType, Uri, workspace } from "vscode";
import { isAbsolute } from "node:path";

export interface GitInfo {
    root: Uri;
    branch?: string;
    remoteUrl?: string;
}

const MAX_DEPTH = 64;

const readText = async (uri: Uri) => new TextDecoder().decode(await workspace.fs.readFile(uri));

const tryReadText = async (uri: Uri) => {
    try {
        return await readText(uri);
    } catch {
        return undefined;
    }
};

const resolvePath = (base: Uri, path: string) => {
    if (!isAbsolute(path) && !path.startsWith("/")) return Uri.joinPath(base, path);
    return base.scheme === "file" ? Uri.file(path) : base.with({ path });
};

async function findGitDir(start: Uri): Promise<{ root: Uri; gitDir: Uri } | undefined> {
    let dir = start;
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
        const dotGit = Uri.joinPath(dir, ".git");
        try {
            const stat = await workspace.fs.stat(dotGit);
            if (stat.type & FileType.Directory) return { root: dir, gitDir: dotGit };
            const match = /^gitdir:\s*(.+)$/m.exec(await readText(dotGit));
            if (match) return { root: dir, gitDir: resolvePath(dir, match[1].trim()) };
        } catch {}

        const parent = Uri.joinPath(dir, "..");
        if (parent.path === dir.path) return undefined;
        dir = parent;
    }
    return undefined;
}

function parseRemoteUrl(config: string): string | undefined {
    const remotes = new Map<string, string>();
    let current: string | undefined;

    for (const line of config.split(/\r?\n/)) {
        const section = /^\s*\[(.+)\]\s*$/.exec(line);
        if (section) {
            current = /^remote\s+"(.+)"$/.exec(section[1].trim())?.[1];
            continue;
        }
        const url = current && /^\s*url\s*=\s*(.+?)\s*$/.exec(line)?.[1];
        if (current && url && !remotes.has(current)) remotes.set(current, url);
    }

    return remotes.get("origin") ?? remotes.values().next().value;
}

export async function readGitInfo(start: Uri): Promise<GitInfo | undefined> {
    const found = await findGitDir(start);
    if (!found) return undefined;

    const head = (await tryReadText(Uri.joinPath(found.gitDir, "HEAD")))?.trim();
    const ref = head && /^ref:\s*refs\/heads\/(.+)$/.exec(head)?.[1];
    const branch = ref || (head && /^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : undefined);

    const commonDir = (await tryReadText(Uri.joinPath(found.gitDir, "commondir")))?.trim();
    const configDir = commonDir ? resolvePath(found.gitDir, commonDir) : found.gitDir;
    const config = await tryReadText(Uri.joinPath(configDir, "config"));

    return { root: found.root, branch, remoteUrl: config ? parseRemoteUrl(config) : undefined };
}

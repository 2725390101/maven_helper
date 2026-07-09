import * as https from 'https';

export interface VersionInfo {
    version: string;
    timestamp: number;
    isSnapshot: boolean;
    isRelease: boolean;
}

export interface DependencyInfo {
    groupId: string;
    artifactId: string;
    version: string;
    scope: string;
}

/**
 * Maven Central Search REST API client.
 * Uses search.maven.org/solrsearch/select
 */
export class MavenCentralClient {

    private static readonly SEARCH_URL = 'https://search.maven.org/solrsearch/select';

    /**
     * Fetch all versions for a given groupId:artifactId.
     * Returns sorted by recency (newest first), deduplicated.
     */
    async fetchVersions(groupId: string, artifactId: string): Promise<VersionInfo[]> {
        const q = `g:${encodeURIComponent(groupId)}+AND+a:${encodeURIComponent(artifactId)}`;
        const url = `${MavenCentralClient.SEARCH_URL}?q=${q}&core=gav&rows=100&wt=json`;

        const json = await this.httpGet(url);
        const docs = json?.response?.docs ?? [];

        const versions: VersionInfo[] = [];
        const seen = new Set<string>();

        for (const doc of docs) {
            const version: string = doc.v;
            if (!version || seen.has(version)) continue;
            seen.add(version);

            const timestamp: number = doc.timestamp || 0;
            const isSnapshot = version.endsWith('-SNAPSHOT');
            const isRelease = !isSnapshot &&
                !version.toLowerCase().match(/.*[-.](rc|beta|alpha|m\d+|milestone|preview).*/);

            versions.push({ version, timestamp, isSnapshot, isRelease });
        }

        // Sort by recency
        versions.sort((a, b) => b.timestamp - a.timestamp);
        return versions;
    }

    /**
     * Fetch the latest stable release.
     */
    async fetchLatestRelease(groupId: string, artifactId: string): Promise<VersionInfo | null> {
        const versions = await this.fetchVersions(groupId, artifactId);
        return versions.find(v => v.isRelease) ?? null;
    }

    private httpGet(url: string): Promise<any> {
        return new Promise((resolve, reject) => {
            https.get(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'MavenHelper-VSCode/1.0' } }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try { resolve(JSON.parse(data)); }
                    catch (e) { reject(new Error(`JSON parse error: ${e}`)); }
                });
            }).on('error', reject);
        });
    }
}

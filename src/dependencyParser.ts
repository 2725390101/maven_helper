import * as vscode from 'vscode';

export interface ParsedDependency {
    groupId: string;
    artifactId: string;
    version: string;
    scope: string;
    range: vscode.Range;       // range in document
    versionRange?: vscode.Range; // range of the version text specifically
}

export interface PomProjectInfo {
    groupId: string;
    artifactId: string;
    version: string;
    dependencies: ParsedDependency[];
    parentGroupId?: string;
    parentArtifactId?: string;
    parentVersion?: string;
    properties: Map<string, string>;
    javaVersion: string;
}

/**
 * Parse pom.xml document to extract dependencies and project info.
 */
export function parsePomDocument(document: vscode.TextDocument): PomProjectInfo {
    const text = document.getText();

    const info: PomProjectInfo = {
        groupId: extractTag(text, 'groupId', 0) ?? 'unknown',
        artifactId: extractTag(text, 'artifactId', 0) ?? 'unknown',
        version: extractTag(text, 'version', 0) ?? '0.0.0',
        dependencies: [],
        properties: new Map(),
        javaVersion: '8'
    };

    // Parse parent
    const parentBlock = extractBlock(text, 'parent');
    if (parentBlock) {
        info.parentGroupId = extractTagInBlock(parentBlock, 'groupId') ?? undefined;
        info.parentArtifactId = extractTagInBlock(parentBlock, 'artifactId') ?? undefined;
        info.parentVersion = extractTagInBlock(parentBlock, 'version') ?? undefined;
    }

    // Parse properties
    const propsBlock = extractBlock(text, 'properties');
    if (propsBlock) {
        const propRegex = /<([a-zA-Z0-9._-]+)>([^<]+)<\/\1>/g;
        let match;
        while ((match = propRegex.exec(propsBlock)) !== null) {
            info.properties.set(match[1], match[2].trim());
        }
    }

    // Detect Java version
    const javaVersionProp = info.properties.get('java.version')
        ?? info.properties.get('maven.compiler.source')
        ?? info.properties.get('maven.compiler.release');
    if (javaVersionProp) {
        info.javaVersion = javaVersionProp;
    }

    // Parse dependencies
    const depsBlock = extractBlock(text, 'dependencies');
    if (depsBlock) {
        const depRegex = /<dependency>([\s\S]*?)<\/dependency>/g;
        let depMatch;
        while ((depMatch = depRegex.exec(depsBlock)) !== null) {
            const depBlock = depMatch[1];
            const dep = parseDependencyBlock(depBlock, text);
            if (dep && dep.groupId && dep.artifactId) {
                info.dependencies.push(dep);
            }
        }
    }

    return info;
}

function parseDependencyBlock(depBlock: string, fullText: string): ParsedDependency | null {
    const groupId = extractTagInBlock(depBlock, 'groupId');
    const artifactId = extractTagInBlock(depBlock, 'artifactId');
    const version = extractTagInBlock(depBlock, 'version');
    const scope = extractTagInBlock(depBlock, 'scope') || 'compile';

    if (!groupId || !artifactId) return null;

    const dep: ParsedDependency = {
        groupId,
        artifactId,
        version: version ?? 'unknown',
        scope,
        range: new vscode.Range(0, 0, 0, 0), // will be set by caller
    };

    // Try to find position in document
    const idx = fullText.indexOf(`<artifactId>${artifactId}</artifactId>`);
    if (idx >= 0) {
        const before = fullText.substring(Math.max(0, idx - 200), idx);
        const groupIdx = fullText.indexOf(`<groupId>${groupId}</groupId>`, Math.max(0, idx - 300));
        if (groupIdx >= 0) {
            const pos = fullText.substring(0, groupIdx).split('\n');
            const line = pos.length - 1;
            const char = pos[pos.length - 1].length;
            dep.range = new vscode.Range(line, char, line, char + `<groupId>${groupId}</groupId>`.length);
        }

        // Find version position
        if (version && version !== 'unknown') {
            const verSearchStart = Math.max(0, idx - 300);
            const verIdx = fullText.indexOf(`<version>${version}</version>`, verSearchStart);
            if (verIdx >= 0) {
                const verPos = fullText.substring(0, verIdx).split('\n');
                const verLine = verPos.length - 1;
                const verChar = verPos[verPos.length - 1].length;
                dep.versionRange = new vscode.Range(verLine, verChar + '<version>'.length, verLine, verChar + `<version>${version}</version>`.length - '</version>'.length);
            }
        }
    }

    return dep;
}

function extractTag(text: string, tag: string, skipNth: number = 0): string | null {
    const regex = new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g');
    let match;
    let count = 0;
    while ((match = regex.exec(text)) !== null) {
        if (count === skipNth) return match[1].trim();
        count++;
    }
    return null;
}

function extractTagInBlock(block: string, tag: string): string | null {
    const regex = new RegExp(`<${tag}>([^<]+)</${tag}>`);
    const match = regex.exec(block);
    return match ? match[1].trim() : null;
}

function extractBlock(text: string, blockName: string): string | null {
    const regex = new RegExp(`<${blockName}>([\\s\\S]*?)</${blockName}>`, 'i');
    const match = regex.exec(text);
    return match ? match[1] : null;
}

/**
 * Resolve a property reference like ${some.version} to its actual value.
 */
export function resolveProperty(value: string, properties: Map<string, string>): string {
    if (!value) return value;
    return value.replace(/\$\{([^}]+)\}/g, (_, key) => properties.get(key) ?? `\${${key}}`);
}

/**
 * Parse Java version string like "17", "1.8", "21" to a number.
 */
export function parseJavaVersion(version: string): number {
    if (!version) return 8;
    if (version.startsWith('1.')) {
        return parseInt(version.substring(2), 10) || 8;
    }
    const match = version.match(/\d+/);
    return match ? parseInt(match[0], 10) : 8;
}

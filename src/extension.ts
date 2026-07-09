import * as vscode from 'vscode';
import { MavenCentralClient, VersionInfo } from './mavenCentralClient';
import { parsePomDocument, parseJavaVersion, resolveProperty } from './dependencyParser';
import { registerHoverProvider } from './hoverProvider';
import { registerDiagnostics } from './diagnostics';
import { registerCodeActions } from './codeActions';

const mavenCentral = new MavenCentralClient();

export function activate(context: vscode.ExtensionContext) {
    console.log('Maven Helper extension activated');

    registerHoverProvider(context, mavenCentral);

    const diagnosticCollection = vscode.languages.createDiagnosticCollection('maven-helper');
    context.subscriptions.push(diagnosticCollection);
    registerDiagnostics(context, diagnosticCollection, mavenCentral);

    registerCodeActions(context, diagnosticCollection, mavenCentral);

    // Command: Show Versions
    context.subscriptions.push(
        vscode.commands.registerCommand('maven-helper.showVersions', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || !editor.document.fileName.endsWith('pom.xml')) {
                vscode.window.showWarningMessage('\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A pom.xml \u6587\u4EF6');
                return;
            }

            const gav = await vscode.window.showInputBox({
                prompt: '\u8F93\u5165 groupId:artifactId',
                placeHolder: 'org.springframework.boot:spring-boot-starter-web'
            });
            if (!gav) return;

            const [gid, aid] = gav.split(':');
            if (!gid || !aid) {
                vscode.window.showErrorMessage('\u683C\u5F0F\u9519\u8BEF\uFF0C\u8BF7\u4F7F\u7528 groupId:artifactId');
                return;
            }

            await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: `\u6B63\u5728\u83B7\u53D6 ${gav} \u7684\u7248\u672C\u5217\u8868...` },
                async () => {
                    try {
                        const versions = await mavenCentral.fetchVersions(gid, aid);
                        if (versions.length === 0) {
                            vscode.window.showInformationMessage(`\u672A\u627E\u5230 ${gav} \u7684\u7248\u672C`);
                            return;
                        }

                        const channel = vscode.window.createOutputChannel('Maven Helper');
                        channel.clear();
                        channel.appendLine(`# \u{1F4CB} \u7248\u672C\u5217\u8868\uFF1A${gav}`);
                        channel.appendLine('');

                        const latestStable = versions.find(v => v.isRelease);
                        if (latestStable) {
                            channel.appendLine(`\u6700\u65B0\u7A33\u5B9A\u7248\uFF1A${latestStable.version} \u2705`);
                            channel.appendLine('');
                        }

                        channel.appendLine('\u7248\u672C\u53F7                          \u7C7B\u578B');
                        channel.appendLine('------------------------------------------');
                        for (const v of versions.slice(0, 50)) {
                            const type = v.isRelease ? '\u2705 \u7A33\u5B9A\u7248' : v.isSnapshot ? '\u{1F536} \u5FEB\u7167\u7248' : '\u{1F538} \u9884\u53D1\u5E03';
                            channel.appendLine(`  ${v.version.padEnd(35)} ${type}`);
                        }
                        channel.show();
                    } catch (e: any) {
                        vscode.window.showErrorMessage(`\u83B7\u53D6\u7248\u672C\u5931\u8D25\uFF1A${e.message}`);
                    }
                }
            );
        })
    );

    // Command: Show Dependency Tree
    context.subscriptions.push(
        vscode.commands.registerCommand('maven-helper.showDependencyTree', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || !editor.document.fileName.endsWith('pom.xml')) {
                vscode.window.showWarningMessage('\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A pom.xml \u6587\u4EF6');
                return;
            }

            const pom = parsePomDocument(editor.document);
            const channel = vscode.window.createOutputChannel('Maven Helper');
            channel.clear();
            channel.appendLine(`# \u{1F4E6} \u4F9D\u8D56\u6811\uFF1A${pom.groupId}:${pom.artifactId}`);
            channel.appendLine('');
            channel.appendLine('\u76F4\u63A5\u4F9D\u8D56 (' + pom.dependencies.length + ' \u4E2A)\uFF1A');
            channel.appendLine('------------------------------------------');

            for (const dep of pom.dependencies) {
                const ver = resolveProperty(dep.version, pom.properties);
                channel.appendLine(`  ${dep.groupId}:${dep.artifactId}:${ver} [${dep.scope}]`);
            }

            const versionMap = new Map<string, Set<string>>();
            for (const dep of pom.dependencies) {
                const key = `${dep.groupId}:${dep.artifactId}`;
                if (!versionMap.has(key)) versionMap.set(key, new Set());
                versionMap.get(key)!.add(resolveProperty(dep.version, pom.properties));
            }

            const conflicts = Array.from(versionMap.entries()).filter(([_, versions]) => versions.size > 1);
            channel.appendLine('');
            if (conflicts.length > 0) {
                channel.appendLine('\u26A0\uFE0F \u7248\u672C\u51B2\u7A81\uFF1A');
                channel.appendLine('------------------------------------------');
                for (const [key, versions] of conflicts) {
                    channel.appendLine(`  ${key} -> ${Array.from(versions).join(', ')}`);
                }
            } else {
                channel.appendLine('\u2705 \u672A\u68C0\u6D4B\u5230\u7248\u672C\u51B2\u7A81');
            }

            channel.show();
        })
    );

    // Command: Check JDK
    context.subscriptions.push(
        vscode.commands.registerCommand('maven-helper.checkJdk', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || !editor.document.fileName.endsWith('pom.xml')) {
                vscode.window.showWarningMessage('\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A pom.xml \u6587\u4EF6');
                return;
            }

            const pom = parsePomDocument(editor.document);
            const projectJdk = parseJavaVersion(pom.javaVersion);

            const channel = vscode.window.createOutputChannel('Maven Helper');
            channel.clear();
            channel.appendLine(`# \u{1F527} JDK \u517C\u5BB9\u6027\u68C0\u67E5`);
            channel.appendLine(`\u9879\u76EE JDK\uFF1A${projectJdk}`);
            channel.appendLine('');
            channel.appendLine('\u4F9D\u8D56                      \u7248\u672C              \u8981\u6C42 JDK   \u517C\u5BB9');
            channel.appendLine('--------------------------------------------------------------');

            let checked = 0;
            let incompatible = 0;

            for (const dep of pom.dependencies) {
                const ver = resolveProperty(dep.version, pom.properties);
                const required = estimateRequiredJdk(dep.groupId, dep.artifactId, ver);
                checked++;
                const ok = projectJdk >= required;
                if (!ok) incompatible++;
                const icon = ok ? '\u2705' : '\u274C';
                channel.appendLine(`  ${dep.groupId}:${dep.artifactId}  ${ver}  JDK ${required}+  ${icon}`);
            }

            channel.appendLine('');
            channel.appendLine(`\u68C0\u67E5\u7ED3\u679C\uFF1A${checked} \u4E2A\u4F9D\u8D56\u4E2D\uFF0C${incompatible} \u4E2A\u4E0D\u517C\u5BB9`);
            if (incompatible > 0) {
                channel.appendLine('\u274C \u90E8\u5206\u4F9D\u8D56\u9700\u8981\u66F4\u9AD8\u7248\u672C\u7684 JDK\uFF01');
            } else {
                channel.appendLine('\u2705 \u6240\u6709\u4F9D\u8D56\u4E0E\u9879\u76EE JDK \u517C\u5BB9');
            }
            channel.show();
        })
    );

    // Command: Recommend Version
    context.subscriptions.push(
        vscode.commands.registerCommand('maven-helper.recommendVersion', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || !editor.document.fileName.endsWith('pom.xml')) {
                vscode.window.showWarningMessage('\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A pom.xml \u6587\u4EF6');
                return;
            }

            const pom = parsePomDocument(editor.document);
            const projectJdk = parseJavaVersion(pom.javaVersion);

            const gav = await vscode.window.showInputBox({
                prompt: '\u8F93\u5165 groupId:artifactId \u83B7\u53D6\u63A8\u8350',
                placeHolder: 'com.google.guava:guava'
            });
            if (!gav) return;

            const [gid, aid] = gav.split(':');
            if (!gid || !aid) {
                vscode.window.showErrorMessage('\u683C\u5F0F\u9519\u8BEF\uFF0C\u8BF7\u4F7F\u7528 groupId:artifactId');
                return;
            }

            await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: '\u6B63\u5728\u5206\u6790\u7248\u672C...' },
                async () => {
                    try {
                        const versions = await mavenCentral.fetchVersions(gid, aid);
                        if (versions.length === 0) {
                            vscode.window.showInformationMessage(`\u672A\u627E\u5230 ${gav} \u7684\u7248\u672C`);
                            return;
                        }

                        const springBootVersion = detectSpringBootVersion(pom);
                        const scored = versions.map(v => ({
                            ...v,
                            score: scoreVersion(v, projectJdk, springBootVersion)
                        }));
                        scored.sort((a, b) => b.score - a.score);

                        const channel = vscode.window.createOutputChannel('Maven Helper');
                        channel.clear();
                        channel.appendLine(`# \u{1F4A1} \u7248\u672C\u63A8\u8350\uFF1A${gav}`);
                        channel.appendLine(`\u9879\u76EE JDK\uFF1A${projectJdk}`);
                        if (springBootVersion) channel.appendLine(`Spring Boot\uFF1A${springBootVersion}`);
                        channel.appendLine('');
                        channel.appendLine('\u7248\u672C                       \u7C7B\u578B         \u8BC4\u5206');
                        channel.appendLine('-----------------------------------------------');

                        for (const v of scored.slice(0, 10)) {
                            const type = v.isRelease ? '\u2705 \u7A33\u5B9A\u7248' : v.isSnapshot ? '\u{1F536} \u5FEB\u7167' : '\u{1F538} \u9884\u53D1\u5E03';
                            channel.appendLine(`  ${v.version.padEnd(28)} ${type}   ${v.score}/100`);
                        }

                        if (scored.length > 0) {
                            const best = scored[0];
                            channel.appendLine('');
                            channel.appendLine(`\u{1F3AF} \u6700\u4F73\u5339\u914D\uFF1A${best.version} (${best.score}/100)`);
                            channel.appendLine('');
                            channel.appendLine('```xml');
                            channel.appendLine('<dependency>');
                            channel.appendLine(`  <groupId>${gid}</groupId>`);
                            channel.appendLine(`  <artifactId>${aid}</artifactId>`);
                            channel.appendLine(`  <version>${best.version}</version>`);
                            channel.appendLine('</dependency>');
                            channel.appendLine('```');
                        }

                        channel.show();
                    } catch (e: any) {
                        vscode.window.showErrorMessage(`\u63A8\u8350\u5931\u8D25\uFF1A${e.message}`);
                    }
                }
            );
        })
    );
}

function scoreVersion(v: VersionInfo, projectJdk: number, springBootVersion: string | null): number {
    let score = 0;
    if (v.isRelease) score += 40;
    else if (!v.isSnapshot) score += 15;
    score += 15;
    if (springBootVersion && v.version.startsWith(extractMajorMinor(springBootVersion))) score += 20;
    return Math.min(100, score);
}

function detectSpringBootVersion(pom: any): string | null {
    for (const dep of pom.dependencies) {
        if (dep.groupId === 'org.springframework.boot' &&
            (dep.artifactId.startsWith('spring-boot-starter') || dep.artifactId === 'spring-boot-autoconfigure')) {
            return resolveProperty(dep.version, pom.properties);
        }
    }
    if (pom.parentGroupId === 'org.springframework.boot') return pom.parentVersion;
    return null;
}

function extractMajorMinor(version: string): string {
    const parts = version.split('.');
    if (parts.length >= 2) return parts[0] + '.' + parts[1];
    return version;
}

function estimateRequiredJdk(groupId: string, artifactId: string, version: string): number {
    const major = parseInt(version.split('.')[0], 10) || 0;
    const minor = parseInt(version.split('.')[1] || '0', 10) || 0;
    if (groupId === 'org.springframework.boot') {
        if (major >= 3) return 17;
        if (major === 2 && minor >= 7) return 17;
        return 8;
    }
    if (groupId === 'org.springframework') {
        if (major >= 6) return 17;
        return 8;
    }
    if (groupId.startsWith('jakarta.')) return 11;
    if (groupId.startsWith('javax.')) return 8;
    if (major >= 30) return 17;
    if (major >= 20) return 11;
    if (major >= 10) return 11;
    return 8;
}

export function deactivate() {}

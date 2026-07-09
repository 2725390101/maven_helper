import * as vscode from 'vscode';
import { MavenCentralClient } from './mavenCentralClient';
import { parsePomDocument, resolveProperty, parseJavaVersion } from './dependencyParser';

export function registerHoverProvider(context: vscode.ExtensionContext, mavenCentral: MavenCentralClient) {
    const hoverProvider = vscode.languages.registerHoverProvider(
        { scheme: 'file', language: 'xml', pattern: '**/pom.xml' },
        {
            async provideHover(document, position, token) {
                const wordRange = document.getWordRangeAtPosition(position, /[a-zA-Z0-9._-]+/);
                if (!wordRange) return null;

                if (!isInsideDependency(document, position)) return null;

                const line = document.lineAt(position.line).text;

                if (line.includes('<version>')) {
                    return await buildComprehensiveHover(document, position, mavenCentral);
                }

                if (line.includes('<artifactId>') || line.includes('<groupId>')) {
                    return await buildDependencySummaryHover(document, position, mavenCentral);
                }

                return null;
            }
        }
    );

    context.subscriptions.push(hoverProvider);
}

function isInsideDependency(document: vscode.TextDocument, position: vscode.Position): boolean {
    const text = document.getText();
    const offset = document.offsetAt(position);

    const depOpen = text.lastIndexOf('<dependency>', offset);
    const depClose = text.lastIndexOf('</dependency>', offset);
    if (depOpen < 0 || depOpen <= depClose) return false;

    const pluginOpen = text.lastIndexOf('<plugin>', offset);
    const pluginClose = text.lastIndexOf('</plugin>', offset);
    if (pluginOpen >= 0 && pluginOpen > depOpen && (pluginClose < 0 || pluginClose > offset)) {
        return false;
    }

    return true;
}

async function buildComprehensiveHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    mavenCentral: MavenCentralClient
): Promise<vscode.Hover | null> {
    const depInfo = extractCurrentDependency(document, position);
    if (!depInfo) return null;

    const { groupId, artifactId, currentVersion } = depInfo;
    const pom = parsePomDocument(document);
    const projectJdk = parseJavaVersion(pom.javaVersion);

    const sections: vscode.MarkdownString[] = [];

    const header = new vscode.MarkdownString();
    header.isTrusted = true;
    header.appendMarkdown(`## \u{1F4E6} \`${groupId}:${artifactId}\`\n\n`);
    header.appendMarkdown(`**\u5F53\u524D\u7248\u672C\uFF1A** \`${currentVersion}\`  \n`);
    header.appendMarkdown(`**\u9879\u76EE JDK\uFF1A** ${projectJdk}`);
    sections.push(header);

    try {
        const versions = await mavenCentral.fetchVersions(groupId, artifactId);
        if (versions.length === 0) {
            const empty = new vscode.MarkdownString();
            empty.appendMarkdown(`\n\n---\n\n\u26A0\uFE0F \u5728 Maven Central \u4E0A\u672A\u627E\u5230\u8BE5\u4F9D\u8D56\u7684\u7248\u672C\u4FE1\u606F\u3002`);
            sections.push(empty);
            return new vscode.Hover(sections, new vscode.Range(position, position));
        }

        const requiredJdk = estimateRequiredJdk(groupId, artifactId, currentVersion);

        const jdkSection = new vscode.MarkdownString();
        jdkSection.appendMarkdown(`\n\n---\n\n### \u{1F527} JDK \u517C\u5BB9\u6027\u68C0\u67E5\n\n`);
        if (requiredJdk > projectJdk) {
            jdkSection.appendMarkdown(`\u274C **\u4E0D\u517C\u5BB9**\n\n`);
            jdkSection.appendMarkdown(`\u5F53\u524D\u7248\u672C \`${currentVersion}\` \u8981\u6C42 **JDK ${requiredJdk}+**\uFF0C\u4F60\u7684\u9879\u76EE\u914D\u7F6E\u662F **JDK ${projectJdk}**\u3002\n\n`);
            jdkSection.appendMarkdown(`\u8FD0\u884C\u65F6\u53EF\u80FD\u629B\u51FA \`UnsupportedClassVersionError\`\uFF0C\u6216\u4F7F\u7528\u4E86\u9879\u76EE JDK \u4E0D\u652F\u6301\u7684\u8BED\u6CD5\u7279\u6027\u3002\n\n`);
            jdkSection.appendMarkdown(`\u89E3\u51B3\u65B9\u6848\uFF1A\n`);
            jdkSection.appendMarkdown(`1. \u5C06\u9879\u76EE JDK \u5347\u7EA7\u5230 **${requiredJdk}+**\uFF08\u4FEE\u6539 \`<java.version>\` \u6216 \`maven.compiler.source\`\uFF09\n`);
            jdkSection.appendMarkdown(`2. \u6216\u6362\u7528\u8BE5\u4F9D\u8D56\u7684\u65E7\u7248\u672C\uFF08\u8981\u6C42 JDK ${projectJdk} \u4EE5\u4E0B\u7684\u7248\u672C\uFF09`);
        } else {
            jdkSection.appendMarkdown(`\u2705 **\u517C\u5BB9**\n\n`);
            jdkSection.appendMarkdown(`\u5F53\u524D\u7248\u672C \`${currentVersion}\` \u8981\u6C42 JDK ${requiredJdk}+\uFF0C\u9879\u76EE JDK ${projectJdk}\uFF0C\u53EF\u4EE5\u6B63\u5E38\u7F16\u8BD1\u548C\u8FD0\u884C\u3002`);
        }
        sections.push(jdkSection);

        const conflictSection = checkConflicts(groupId, artifactId, pom);
        if (conflictSection) {
            sections.push(conflictSection);
        } else {
            const noConflict = new vscode.MarkdownString();
            noConflict.appendMarkdown(`\n\n---\n\n### \u{1F517} \u7248\u672C\u51B2\u7A81\u68C0\u6D4B\n\n`);
            noConflict.appendMarkdown(`\u2705 **\u65E0\u51B2\u7A81**\n\n`);
            noConflict.appendMarkdown(`\u8BE5\u4F9D\u8D56\u5728 pom.xml \u4E2D\u53EA\u51FA\u73B0\u4E86\u4E00\u6B21\uFF0C\u4E0D\u5B58\u5728\u7248\u672C\u51B2\u7A81\u3002`);
            sections.push(noConflict);
        }

        const latestStable = versions.find(v => v.isRelease);
        const stableSection = new vscode.MarkdownString();
        stableSection.appendMarkdown(`\n\n---\n\n### \u{1F195} \u6700\u65B0\u7A33\u5B9A\u7248\n\n`);
        if (latestStable) {
            if (latestStable.version !== currentVersion) {
                stableSection.appendMarkdown(`\u6700\u65B0\u7A33\u5B9A\u7248\uFF1A\`${latestStable.version}\`\uFF0C\u4F60\u5F53\u524D\u4F7F\u7528\uFF1A\`${currentVersion}\`\n\n`);
                const stableJdk = estimateRequiredJdk(groupId, artifactId, latestStable.version);
                if (stableJdk > projectJdk) {
                    stableSection.appendMarkdown(`\u26A0\uFE0F \u5347\u7EA7\u5230 \`${latestStable.version}\` \u9700\u8981 **JDK ${stableJdk}+**\uFF0C\u800C\u4F60\u7684\u9879\u76EE\u662F JDK ${projectJdk}\uFF0C\u5347\u7EA7\u540E\u9700\u540C\u6B65\u5347\u7EA7\u9879\u76EE JDK\u3002`);
                } else {
                    stableSection.appendMarkdown(`\u2705 \`${latestStable.version}\` \u4E0E\u4F60\u7684 JDK ${projectJdk} \u517C\u5BB9\uFF0C\u53EF\u4EE5\u5B89\u5168\u5347\u7EA7\u3002`);
                }
            } else {
                stableSection.appendMarkdown(`\u2705 \u4F60\u5DF2\u5728\u4F7F\u7528\u6700\u65B0\u7A33\u5B9A\u7248\u3002\u5F53\u524D\u7248\u672C \`${currentVersion}\` \u5C31\u662F Maven Central \u4E0A\u7684\u6700\u65B0\u7A33\u5B7D\u7248\u672C\uFF0C\u65E0\u9700\u66F4\u65B0\u3002`);
            }
        }
        sections.push(stableSection);

        const listSection = buildVersionList(versions, projectJdk, groupId, artifactId);
        sections.push(listSection);

        return new vscode.Hover(sections, new vscode.Range(position, position));

    } catch {
        const fallback = new vscode.MarkdownString();
        fallback.appendMarkdown(`## \u{1F4E6} \`${groupId}:${artifactId}\`\n\n`);
        fallback.appendMarkdown(`\u7248\u672C\uFF1A\`${currentVersion}\`\n\n`);
        fallback.appendMarkdown(`### \u26A0\uFE0F \u7F51\u7EDC\u9519\u8BEF\n\n`);
        fallback.appendMarkdown(`\u65E0\u6CD5\u8FDE\u63A5 Maven Central \u83B7\u53D6\u7248\u672C\u6570\u636E\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u8FDE\u63A5\u3002`);

        const conflictSection = checkConflicts(groupId, artifactId, pom);
        const parts = [fallback];
        if (conflictSection) {
            parts.push(conflictSection);
        }
        return new vscode.Hover(parts, new vscode.Range(position, position));
    }
}

async function buildDependencySummaryHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    mavenCentral: MavenCentralClient
): Promise<vscode.Hover | null> {
    const depInfo = extractCurrentDependency(document, position);
    if (!depInfo) return null;

    const { groupId, artifactId, currentVersion } = depInfo;
    const pom = parsePomDocument(document);
    const projectJdk = parseJavaVersion(pom.javaVersion);

    const md = new vscode.MarkdownString();
    md.isTrusted = true;
    md.appendMarkdown(`## \u{1F4E6} \`${groupId}:${artifactId}\`\n\n`);
    md.appendMarkdown(`\u7248\u672C\uFF1A\`${currentVersion}\`  \n`);

    const requiredJdk = estimateRequiredJdk(groupId, artifactId, currentVersion);
    const jdkOk = requiredJdk <= projectJdk;
    md.appendMarkdown(`\u8981\u6C42 JDK\uFF1A${requiredJdk}+ ${jdkOk ? '\u2705 \u517C\u5BB9' : '\u274C \u4E0D\u517C\u5BB9'}  \n`);
    md.appendMarkdown(`\u9879\u76EE JDK\uFF1A${projectJdk}  \n`);

    try {
        const latest = await mavenCentral.fetchLatestRelease(groupId, artifactId);
        if (latest && latest.version !== currentVersion) {
            md.appendMarkdown(`\u{1F195} \u6700\u65B0\u7A33\u5B9A\u7248\uFF1A\`${latest.version}\`  \n`);
        } else if (latest) {
            md.appendMarkdown(`\u2705 \u5DF2\u662F\u6700\u65B0  \n`);
        }
    } catch { /* skip */ }

    md.appendMarkdown(`\n[\u5728 Maven Central \u67E5\u770B \u2192](https://search.maven.org/article/${groupId}/${artifactId})`);
    md.appendMarkdown(`\n\n*\u60AC\u505C\u5728\u7248\u672C\u53F7\u4E0A\u53EF\u67E5\u770B\u5B8C\u6574\u5206\u6790*`);

    return new vscode.Hover(md, new vscode.Range(position, position));
}

function extractCurrentDependency(document: vscode.TextDocument, position: vscode.Position) {
    const text = document.getText();
    const offset = document.offsetAt(position);
    const before = text.substring(0, offset);
    const depStart = before.lastIndexOf('<dependency>');
    if (depStart < 0) return null;

    const after = text.substring(offset);
    const depEnd = after.indexOf('</dependency>');
    const depBlock = text.substring(depStart, depEnd >= 0 ? offset + depEnd : offset + 500);

    const gMatch = /<groupId>([^<]+)<\/groupId>/.exec(depBlock);
    const aMatch = /<artifactId>([^<]+)<\/artifactId>/.exec(depBlock);
    const vMatch = /<version>([^<]+)<\/version>/.exec(depBlock);

    if (!gMatch || !aMatch) return null;

    const pom = parsePomDocument(document);

    return {
        groupId: gMatch[1],
        artifactId: aMatch[1],
        currentVersion: vMatch ? resolveProperty(vMatch[1], pom.properties) : 'unknown'
    };
}

function checkConflicts(groupId: string, artifactId: string, pom: any): vscode.MarkdownString | null {
    const key = `${groupId}:${artifactId}`;
    const allVersions: string[] = [];

    for (const dep of pom.dependencies) {
        const depKey = `${dep.groupId}:${dep.artifactId}`;
        if (depKey === key) {
            const ver = resolveProperty(dep.version, pom.properties);
            if (!allVersions.includes(ver)) {
                allVersions.push(ver);
            }
        }
    }

    if (allVersions.length <= 1) return null;

    const section = new vscode.MarkdownString();
    section.appendMarkdown(`\n\n---\n\n### \u26A0\uFE0F \u7248\u672C\u51B2\u7A81\u68C0\u6D4B\n\n`);
    section.appendMarkdown(`\u26A0\uFE0F **\u5B58\u5728\u51B2\u7A81**\n\n`);
    section.appendMarkdown(`\u540C\u4E00\u4F9D\u8D56 \`${key}\` \u5728 pom.xml \u4E2D\u88AB\u58F0\u660E\u4E86 **${allVersions.length} \u6B21**\uFF0C\u4E14\u7248\u672C\u4E0D\u4E00\u81F4\uFF1A\n\n`);
    for (const v of allVersions) {
        section.appendMarkdown(`- \`${v}\`\n`);
    }
    section.appendMarkdown(`\n**\u542B\u4E49\uFF1A**\u4F60\u7684\u76F4\u63A5\u4F9D\u8D56\u6216\u4F20\u9012\u4F9D\u8D56\u5404\u81EA\u8981\u6C42\u4E86\u8BE5\u5E93\u7684\u4E0D\u540C\u7248\u672C\u3002Maven \u4F1A\u901A\u8FC7\u201C\u5C31\u8FD1\u539F\u5219\u201D\u6216\u201C\u6700\u5148\u58F0\u660E\u539F\u5219\u201D\u81EA\u52A8\u9009\u62E9\u4E00\u4E2A\u7248\u672C\u4EF2\u88C1\uFF0C\u4F46\u9009\u51FA\u7684\u7248\u672C\u53EF\u80FD\u4E0D\u662F\u4F60\u671F\u671B\u7684\u3002\n\n`);
    section.appendMarkdown(`**\u5982\u4F55\u4FEE\u590D\uFF1A**\n`);
    section.appendMarkdown(`1. \u5728 \`<dependencyManagement>\` \u4E2D\u660E\u786E\u6307\u5B9A\u7EDF\u4E00\u7248\u672C\n`);
    section.appendMarkdown(`2. \u4F7F\u7528 \`mvn dependency:tree\` \u67E5\u770B\u662F\u54EA\u4E9B\u4F9D\u8D56\u5F15\u5165\u4E86\u4E0D\u540C\u7248\u672C\n`);
    section.appendMarkdown(`3. \u7528 \`<exclusions>\` \u6392\u9664\u4F20\u9012\u4F9D\u8D56\u4E2D\u4E0D\u9700\u8981\u7684\u7248\u672C`);
    return section;
}

function buildVersionList(versions: any[], projectJdk: number, groupId: string, artifactId: string): vscode.MarkdownString {
    const section = new vscode.MarkdownString();
    section.appendMarkdown(`\n\n---\n\n### \u{1F4CB} Maven Central \u7248\u672C\u5217\u8868\n\n`);
    section.appendMarkdown(`\u5171\u627E\u5230 **${versions.length}** \u4E2A\u7248\u672C\uFF0C\u4EE5\u4E0B\u4E3A\u6700\u8FD1\u53D1\u5E03\u7684\u7248\u672C\uFF1A\n\n`);

    const shown = versions.slice(0, 20);
    for (const v of shown) {
        const type = v.isRelease ? '\u2705 \u7A33\u5B9A\u7248' : v.isSnapshot ? '\u{1F536} \u5FEB\u7167\u7248' : '\u{1F538} \u9884\u53D1\u5E03';
        const jdk = estimateRequiredJdk(groupId, artifactId, v.version);
        const jdkOk = jdk <= projectJdk;
        const compat = jdkOk ? '\u2705 \u517C\u5BB9' : '\u274C \u4E0D\u517C\u5BB9';
        section.appendMarkdown(`- \`${v.version}\` \u2003 ${type} \u2003 \u8981\u6C42 JDK ${jdk}+ \u2003 ${compat}\n`);
    }

    if (versions.length > 20) {
        section.appendMarkdown(`\n*...\u8FD8\u6709 ${versions.length - 20} \u4E2A\u7248\u672C\u672A\u663E\u793A\u3002\u4F7F\u7528 Ctrl+Shift+P \u2192 "Maven Helper: \u67E5\u770B\u4F9D\u8D56\u7684\u6240\u6709\u7248\u672C" \u67E5\u770B\u5B8C\u6574\u5217\u8868\u3002*\n`);
    }

    section.appendMarkdown(`\n> **\u8BF4\u660E\uFF1A**\u201C\u8981\u6C42 Java\u201D\u662F\u6839\u636E\u8BE5\u4F9D\u8D56\u6240\u5C5E\u751F\u6001\uFF08Spring Boot\u3001Jakarta EE \u7B49\uFF09\u548C\u7248\u672C\u53F7\u63A8\u65AD\u7684\u4F30\u8BA1\u503C\u3002\u517C\u5BB9\u6027\u4EE5\u4F60\u9879\u76EE\u5F53\u524D\u914D\u7F6E\u7684 **JDK ${projectJdk}** \u4E3A\u57FA\u51C6\u3002`);
    return section;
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
        if (major >= 5) return 8;
        return 8;
    }
    if (groupId.startsWith('org.springframework.cloud')) {
        if (major >= 2022) return 17;
        if (major >= 4) return 17;
        return 8;
    }
    if (groupId === 'org.springframework.security') {
        if (major >= 6) return 17;
        return 8;
    }
    if (groupId.startsWith('jakarta.')) return 11;
    if (groupId.startsWith('javax.')) return 8;
    if (groupId === 'org.projectlombok') return 8;
    if (groupId === 'org.slf4j' || groupId === 'ch.qos.logback') {
        if (major >= 2) return 11;
        return 8;
    }
    if (groupId === 'org.apache.logging.log4j') {
        if (major >= 3) return 17;
        return 8;
    }
    if (groupId === 'com.fasterxml.jackson.core' || groupId.startsWith('com.fasterxml.jackson')) {
        if (major >= 3) return 17;
        if (major >= 2 && minor >= 17) return 11;
        return 8;
    }
    if (groupId === 'com.google.guava') {
        if (major >= 33) return 11;
        return 8;
    }
    if (groupId === 'org.hibernate' || groupId.startsWith('org.hibernate.orm')) {
        if (major >= 6 && minor >= 5) return 17;
        if (major >= 6) return 11;
        return 8;
    }
    if (groupId === 'org.junit.jupiter' || groupId === 'org.junit') {
        if (major >= 5) return 8;
        return 5;
    }
    if (groupId === 'org.mockito') {
        if (major >= 5) return 11;
        return 8;
    }
    if (groupId === 'org.assertj') {
        if (major >= 3 && minor >= 26) return 17;
        return 8;
    }
    if (groupId === 'org.testcontainers' || groupId.startsWith('org.testcontainers.')) {
        if (major >= 2) return 17;
        return 8;
    }
    if (groupId.startsWith('org.jetbrains.kotlin')) {
        if (major >= 2) return 17;
        if (major >= 1 && minor >= 9) return 11;
        return 8;
    }
    if (groupId.startsWith('org.apache.commons')) return 8;
    if (groupId === 'io.netty' || groupId.startsWith('io.netty.')) {
        if (major >= 5) return 17;
        return 8;
    }
    if (groupId.startsWith('io.micrometer')) {
        if (major >= 2) return 17;
        return 8;
    }
    if (groupId.startsWith('io.projectreactor')) {
        if (major >= 3 && minor >= 6) return 17;
        return 8;
    }
    if (groupId === 'com.mysql' || groupId === 'mysql') {
        if (major >= 9) return 17;
        return 8;
    }
    if (groupId === 'org.postgresql') {
        if (major >= 42 && minor >= 7) return 11;
        return 8;
    }
    if (major >= 30) return 17;
    if (major >= 20) return 11;
    if (major >= 10) return 11;
    return 8;
}

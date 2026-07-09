import * as vscode from 'vscode';
import { MavenCentralClient } from './mavenCentralClient';

export function registerCodeActions(
    context: vscode.ExtensionContext,
    diagnosticCollection: vscode.DiagnosticCollection,
    mavenCentral: MavenCentralClient
) {
    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider(
            { scheme: 'file', language: 'xml', pattern: '**/pom.xml' },
            {
                async provideCodeActions(document, range, contextDiag, token) {
                    const actions: vscode.CodeAction[] = [];
                    const line = document.lineAt(range.start.line).text;

                    if (!line.includes('<version>')) return actions;

                    const text = document.getText();
                    const offset = document.offsetAt(range.start);
                    const before = text.substring(0, offset);
                    const depStart = before.lastIndexOf('<dependency>');

                    const pluginOpen = before.lastIndexOf('<plugin>');
                    const pluginClose = before.lastIndexOf('</plugin>');
                    if (depStart < 0 || (pluginOpen > depStart && pluginClose < depStart)) return actions;

                    const after = text.substring(offset);
                    const depEnd = after.indexOf('</dependency>');
                    const depBlock = text.substring(depStart, depEnd >= 0 ? offset + depEnd : offset + 500);

                    const gMatch = /<groupId>([^<]+)<\/groupId>/.exec(depBlock);
                    const aMatch = /<artifactId>([^<]+)<\/artifactId>/.exec(depBlock);
                    const vMatch = /<version>([^<]+)<\/version>/.exec(depBlock);

                    if (!gMatch || !aMatch || !vMatch) return actions;

                    const groupId = gMatch[1];
                    const artifactId = aMatch[1];

                    // Action 1: Show all versions
                    const lookupAction = new vscode.CodeAction(
                        `\u{1F50D} \u67E5\u770B ${groupId}:${artifactId} \u7684\u6240\u6709\u53EF\u7528\u7248\u672C`,
                        vscode.CodeActionKind.Empty
                    );
                    lookupAction.command = {
                        command: 'maven-helper.showVersions',
                        title: 'Show Versions',
                        arguments: []
                    };
                    actions.push(lookupAction);

                    // Action 2: Recommend best version
                    const recommendAction = new vscode.CodeAction(
                        `\u{1F4A1} \u4E3A ${groupId}:${artifactId} \u667A\u80FD\u63A8\u8350\u6700\u4F73\u7248\u672C`,
                        vscode.CodeActionKind.Empty
                    );
                    recommendAction.command = {
                        command: 'maven-helper.recommendVersion',
                        title: 'Recommend Version',
                        arguments: []
                    };
                    actions.push(recommendAction);

                    // Action 3: Update to latest stable
                    try {
                        const latest = await mavenCentral.fetchLatestRelease(groupId, artifactId);
                        const currentVer = vMatch[1];
                        if (latest && latest.version !== currentVer) {
                            const updateAction = new vscode.CodeAction(
                                `\u2B06\uFE0F \u66F4\u65B0\u5230\u6700\u65B0\u7A33\u5B9A\u7248\uFF1A${latest.version}`,
                                vscode.CodeActionKind.Refactor
                            );
                            updateAction.edit = new vscode.WorkspaceEdit();
                            const verStart = depBlock.indexOf('<version>') + '<version>'.length;
                            const verEnd = depBlock.indexOf('</version>');
                            if (verStart > 0 && verEnd > verStart) {
                                const verRange = new vscode.Range(
                                    document.positionAt(depStart + verStart),
                                    document.positionAt(depStart + verEnd)
                                );
                                updateAction.edit.replace(document.uri, verRange, latest.version);
                            }
                            actions.push(updateAction);
                        }
                    } catch { /* skip */ }

                    return actions;
                }
            },
            { providedCodeActionKinds: [vscode.CodeActionKind.Empty, vscode.CodeActionKind.Refactor] }
        )
    );
}

import * as vscode from 'vscode';
import { MavenCentralClient } from './mavenCentralClient';

// Diagnostics disabled per user preference.
// All information is shown via hover instead.
export function registerDiagnostics(
    context: vscode.ExtensionContext,
    collection: vscode.DiagnosticCollection,
    mavenCentral: MavenCentralClient
) {
    // No-op: no diagnostic underlines
}

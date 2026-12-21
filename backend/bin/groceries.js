#!/usr/bin/env node
// Command-line access to the Groceries app, for people and AI agents.
// Talks to the running server's HTTP API so open apps update live.
import { run } from '../src/cli/run.js';

process.exitCode = await run(process.argv.slice(2));

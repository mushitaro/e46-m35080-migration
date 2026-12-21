/**
 * What the tab says to the Matrix relay when it connects: its tools, its guide, and the answer of
 * migration_capabilities. (Nothing sends this yet - there is no link. This is only the shape, held
 * to the relay's contract by a test so the two cannot drift before the link is built.)
 *
 * The relay (matrix-tsunagi, bridge/src/catalog.ts) takes from an app whose tools come from its
 * tab:
 *
 *     {type:'hello', proto:2, app, build, tools:[{name, description, inputSchema, scope}],
 *      guide:{version, index, topics}, capabilities}
 *
 * It answers `migration_guide` itself from `guide`, and refuses a hello that lists a tool of that
 * name; it answers `migration_capabilities` from `capabilities`, and wants that tool in the list.
 * Every tool goes in: which of them a connection may call is the grant's scope, which `callTool`
 * checks again here.
 */

import { GUIDE, GUIDE_VERSION } from './guide';
import { CAPABILITIES, toolsFor } from './tools';

/** The relay's name for this app: its TSUNAGI///M category. Tool names start with it. */
export const HELLO_APP = 'migration';

/** The tool the relay answers itself from the guide. The tab must not list one of this name. */
export const RELAY_GUIDE_TOOL = `${HELLO_APP}_guide`;

export function helloOf(build: string) {
  return {
    type: 'hello' as const,
    proto: 2 as const,
    app: HELLO_APP,
    build,
    tools: toolsFor(['read', 'control']),
    guide: { version: GUIDE_VERSION, index: GUIDE, topics: {} as Record<string, string> },
    capabilities: CAPABILITIES,
  };
}

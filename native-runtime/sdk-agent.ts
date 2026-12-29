import { createAgent as create } from '@ui-sdk/core/agent';
import { lendPage, onThePage } from './sdk-page';

/**
 * UI SDK's agent (`@ui-sdk/react/agent`) on a phone: it reads the components on the screen and runs their actions, as it
 * does on a page. It looks for them in a document, so it is lent one for as long as it works.
 */

export { agentTools, registerTools } from '@ui-sdk/core/agent';

type Agent = ReturnType<typeof create>;

/** A function that waits, with the page there until it is done. */
const throughout = <Given extends unknown[], Answer>(run: (...given: Given) => Promise<Answer>) => async (...given: Given): Promise<Answer> => {
  const giveBack = lendPage();
  try {
    return await run(...given);
  } finally {
    giveBack();
  }
};

export function createAgent(options?: Parameters<typeof create>[0]): Agent {
  const agent = onThePage(() => create(options));
  const { snapshot, act, query, subscribe } = agent;
  // the same object: the core knows an agent by it
  return Object.assign(agent, { snapshot: () => onThePage(snapshot), act: throughout(act), query: throughout(query), subscribe: (listener: Parameters<Agent['subscribe']>[0]) => onThePage(() => subscribe(listener)) });
}

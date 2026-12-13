'use client';

import { useState } from 'react';
import { agentBlocks, type AgentBlock } from './agent-panel-data';

export function AgentBlockFields({ blocks, enabled = [] }: { blocks: AgentBlock[]; enabled?: AgentBlock[] }) {
  const [sync, setSync] = useState(enabled.includes('sync'));
  const [retry, setRetry] = useState(sync && enabled.includes('sync_retry'));
  return <>
    {blocks.map(block => <label key={block}>
      {block === 'sync' ? <input name="blocks" type="checkbox" value={block} checked={sync} onChange={event => {
        setSync(event.target.checked);
        if (!event.target.checked) setRetry(false);
      }} /> : block === 'sync_retry' ? <input name="blocks" type="checkbox" value={block}
        checked={retry} disabled={!sync} onChange={event => setRetry(event.target.checked)} /> :
        <input name="blocks" type="checkbox" value={block} defaultChecked={enabled.includes(block)} />}
      {' '}{agentBlocks[block]}
    </label>)}
    {blocks.includes('sync_retry') && <p>Подготовку повтора можно включить вместе с блоком «{agentBlocks.sync}».</p>}
  </>;
}

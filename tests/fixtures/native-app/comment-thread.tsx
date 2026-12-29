import { useState } from 'react';

interface CommentData {
  id: string;
  author: string;
  body: string;
  likes: number;
  replies?: CommentData[];
}

const COMMENTS: CommentData[] = [
  {
    id: 'a',
    author: 'Noor',
    body: 'Love the new editor. The outline view is what I was missing.',
    likes: 4,
    replies: [{ id: 'a1', author: 'Sam', body: 'Same here!', likes: 1 }],
  },
  { id: 'b', author: 'Theo', body: 'Is there a way to export to Markdown?', likes: 0 },
];

function CommentItem({ comment, depth = 0 }: { comment: CommentData; depth?: number }) {
  const [liked, setLiked] = useState(false);
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState('');
  const [replies, setReplies] = useState(comment.replies ?? []);
  const likes = comment.likes + (liked ? 1 : 0);

  return (
    <li className={depth > 0 ? 'ml-4 border-l-2 border-gray-100 pl-4' : undefined}>
      <div className="py-3">
        <p className="text-sm">
          <b>{comment.author}</b> <span className="text-gray-700">{comment.body}</span>
        </p>
        <div className="mt-1 flex gap-4 text-xs font-medium text-gray-500">
          <button onClick={() => setLiked(!liked)} className={liked ? 'text-pink-600' : ''}>
            {likes > 0 ? `${likes} ${likes === 1 ? 'like' : 'likes'}` : 'Like'}
          </button>
          <button onClick={() => setReplying(!replying)} aria-expanded={replying}>Reply</button>
        </div>
        {replying && (
          <form
            className="mt-2 flex items-start gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim()) return;
              setReplies([...replies, { id: `${comment.id}-${replies.length + 1}`, author: 'You', body: draft, likes: 0 }]);
              setDraft('');
              setReplying(false);
            }}
          >
            <textarea aria-label={`Reply to ${comment.author}`} rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} className="flex-1 resize-none rounded border border-gray-300 p-2 text-sm" />
            <button type="submit" className="rounded bg-gray-900 px-3 py-1.5 text-xs text-white">Post</button>
          </form>
        )}
      </div>
      {replies.length > 0 && (
        <ul>
          {replies.map((reply) => (
            <CommentItem key={reply.id} comment={reply} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function CommentThread({ comments = COMMENTS }: { comments?: CommentData[] }) {
  const total = comments.reduce((n, c) => n + 1 + (c.replies?.length ?? 0), 0);
  return (
    <div>
      <h2 className="text-lg font-semibold">{total} comments</h2>
      <ul className="divide-y divide-gray-200">
        {comments.map((comment) => (
          <CommentItem key={comment.id} comment={comment} />
        ))}
      </ul>
    </div>
  );
}

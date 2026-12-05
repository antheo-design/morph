import { GitBranch, MoreHorizontal } from 'lucide-react';
import { Badge } from './badge';
import { Button } from './button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './card';

type Status = 'live' | 'building' | 'failed';

const statusTone = { live: 'success', building: 'warning', failed: 'danger' } as const;
const statusLabel: Record<Status, string> = { live: 'Live', building: 'Building', failed: 'Failed' };

export interface ProjectCardProps {
  name: string;
  description: string;
  branch: string;
  status: Status;
  updatedAt: string;
  onOpen?: () => void;
}

export function ProjectCard({ name, description, branch, status, updatedAt, onOpen }: ProjectCardProps) {
  return (
    <Card className="w-80">
      <CardHeader className="flex-row items-start justify-between">
        <div className="space-y-1">
          <CardTitle>{name}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        <Button variant="ghost" size="icon" aria-label="Project options" className="-mr-2 -mt-1 h-8 w-8">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </CardHeader>
      <CardContent className="flex items-center gap-3 text-sm text-zinc-600">
        <Badge tone={statusTone[status]} dot>
          {statusLabel[status]}
        </Badge>
        <span className="inline-flex items-center gap-1">
          <GitBranch className="h-3.5 w-3.5" />
          {branch}
        </span>
      </CardContent>
      <CardFooter className="justify-between">
        <span className="text-xs text-zinc-500">Updated {updatedAt}</span>
        <Button size="sm" variant="outline" onClick={onOpen}>
          Open
        </Button>
      </CardFooter>
    </Card>
  );
}

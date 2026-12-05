import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { WebGLErrorBoundary } from '../../../../../src/components/ui/liquid-glass-carousel-utils/webgl-error-boundary.WebGLErrorBoundary.component';

/** A host that changes the bridged class component's text from its own side (Angular: the text is an input). */
@Component({
  selector: 'boundary-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [WebGLErrorBoundary],
  template: `<div style="padding: 16px; font-family: sans-serif"><button type="button" (click)="label.set('Scene two is ready')">Change</button><p><web-gl-error-boundary [children]="label()" /></p></div>`,
})
export class BoundaryHost {
  protected readonly label = signal('Scene one');
}
export default BoundaryHost;

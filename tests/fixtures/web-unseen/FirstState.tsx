import * as React from 'react';
interface State { n: number } interface Props { step?: number }
export class FirstState extends React.Component<Props, State> {
  state: State;
  constructor(props: Props) { super(props); this.state = { n: props.step ?? 1 }; }
  render() { return <button onClick={() => this.setState({ n: this.state.n + (this.props.step ?? 1) })}>{this.state.n}</button>; }
}

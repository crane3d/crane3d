import { render } from 'preact';
import { EditorSignals } from "../../editor/EditorSignals";
import { AbstractDialog } from "../../command/AbstractDialog";
import { OffsetFaceParams } from "./OffsetFaceFactory";
import { Agent } from '../../editor/DatabaseLike';

export class OffsetFaceDialog extends AbstractDialog<OffsetFaceParams> {
    name = "Offset face";

    constructor(protected readonly params: OffsetFaceParams, private readonly agent: Agent, signals: EditorSignals) {
        super(signals);
    }

    render() {
        const { agent } = this;
        const { distance, degrees } = this.params;

        render(
            <>
                <ul>
                    {agent === 'user' &&
                        <ol>
                            <crane3d-prompt name="Select edges" description="to fillet or chamfer"></crane3d-prompt>
                        </ol>
                    }
                    <li>
                        <label for="distance">Distance</label>
                        <div class="fields">
                            <crane3d-number-scrubber name="distance" value={distance} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="degrees">Degrees</label>
                        <div class="fields">
                            <crane3d-number-scrubber name="degrees" value={degrees} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                </ul>
            </>, this);
    }
}
customElements.define('offset-face-dialog', OffsetFaceDialog);

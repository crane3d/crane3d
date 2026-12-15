import { render } from 'preact';
import { AbstractDialog } from "../../command/AbstractDialog";
import { EditorSignals } from "../../editor/EditorSignals";
import { RectangularArrayParams } from './ArrayFactory';

export class RectangularArrayDialog extends AbstractDialog<RectangularArrayParams> {
    readonly name = "Rectangular array";

    constructor(protected readonly params: RectangularArrayParams, signals: EditorSignals) {
        super(signals);
    }

    render() {
        const { distance1, distance2, num1, num2, step1, step2 } = this.params;

        render(
            <>
                <ol>
                    <crane3d-prompt name="Select solids or curves" description="to duplicate"></crane3d-prompt>
                    <crane3d-prompt name="Select endpoint 1" description="of the first direction of the array"></crane3d-prompt>
                    <crane3d-prompt name="Select endpoint 2" description="of the second direction of the array"></crane3d-prompt>
                </ol>

                <ul>
                    <li>
                        <label for="distance1">Distance 1</label>
                        <div class="fields">
                            <crane3d-number-scrubber name="distance1" value={distance1} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="num1">Number</label>
                        <div class="fields">
                            <crane3d-number-scrubber precision={1} name="num1" value={num1} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="distance2">Distance 2</label>
                        <div class="fields">
                            <crane3d-number-scrubber name="distance2" value={distance2} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="num2">Repeat</label>
                        <div class="fields">
                            <crane3d-number-scrubber precision={1} name="num2" value={num2} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                </ul></>, this);
    }
}
customElements.define('crane3d-rectangular-array-dialog', RectangularArrayDialog);

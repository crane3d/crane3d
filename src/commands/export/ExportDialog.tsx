import { render } from 'preact';
import { EditorSignals } from "../../editor/EditorSignals";
import { AbstractDialog } from "../../command/AbstractDialog";
import { ExportParams } from "./ExportFactory";

export class ExportDialog extends AbstractDialog<ExportParams> {
    name = "Export";

    constructor(protected readonly params: ExportParams, signals: EditorSignals) {
        super(signals);
    }

    render() {
        const { sag, angle, length, maxCount } = this.params;

        render(
            <>
                <ul>
                    <li>
                        <label for="sag">
                            Sag
                            <crane3d-tooltip>Maximum allowable deviation (in centimeters). Usually this is the only thing you need to change.</crane3d-tooltip>
                        </label>
                        <div class="fields">
                            <crane3d-number-scrubber name="sag" value={sag} min={0} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="angle">
                            Angle
                            <crane3d-tooltip>Maximum allowable angular deviation (in radians). With this you can add more detail to tight turns over small areas.</crane3d-tooltip>
                        </label>
                        <div class="fields">
                            <crane3d-number-scrubber name="angle" value={angle} min={0} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="length">
                            length
                            <crane3d-tooltip>Maximum length of any edge. If some edges are too long or stretched, decrease this</crane3d-tooltip>
                        </label>
                        <div class="fields">
                            <crane3d-number-scrubber name="length" value={length} min={0} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                    <li>
                        <label for="maxCount">
                            Max Count
                            <crane3d-tooltip>Per face, the maximum number of triangulations allowed.</crane3d-tooltip>
                        </label>
                        <div class="fields">
                            <crane3d-number-scrubber name="maxCount" value={maxCount} min={0} onchange={this.onChange} onscrub={this.onChange} onfinish={this.onChange}></crane3d-number-scrubber>
                        </div>
                    </li>
                </ul>
            </>, this);
    }
}
customElements.define('export-dialog', ExportDialog);
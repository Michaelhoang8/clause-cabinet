// SPDX-License-Identifier: MIT
// Two ready/valid producers share a four-entry, registered-output FIFO.
// BUG is a deliberate verification fixture; production candidate is BUG=0.
module stream_queue #(
    parameter integer BUG = 0
) (
    input wire clk,
    input wire rst,
    input wire flush,
    input wire a_valid,
    input wire [7:0] a_data,
    output wire a_ready,
    input wire b_valid,
    input wire [7:0] b_data,
    output wire b_ready,
    output wire out_valid,
    output wire [8:0] out_data,
    input wire out_ready,
    output reg [2:0] occupancy,
    output wire selected,
    output wire push,
    output wire pop
);
    reg [8:0] memory [0:3];
    reg [1:0] read_pointer;
    reg [1:0] write_pointer;
    reg turn;

    assign out_valid = !rst && !flush && occupancy != 0;
    assign out_data = memory[read_pointer];
    assign pop = out_valid && out_ready;
    wire space = occupancy < 4 || pop;
    // turn denotes the preferred source when both are requesting.
    assign selected = b_valid && (!a_valid || (BUG != 2 && turn));
    assign a_ready = BUG != 4 && !rst && !flush && space && !selected;
    assign b_ready = BUG != 4 && !rst && !flush && space && selected;
    assign push = (a_valid && a_ready) || (b_valid && b_ready);

    always @(posedge clk) begin
        if (rst || (flush && BUG != 3)) begin
            occupancy <= 0;
            read_pointer <= 0;
            write_pointer <= 0;
            turn <= 0;
        end else begin
            if (push) begin
                memory[write_pointer] <= selected ? {1'b1, b_data} : {1'b0, a_data};
                write_pointer <= write_pointer + 1'b1;
                turn <= !selected;
            end
            // BUG=1 advances the head while the downstream consumer is stalled.
            if (pop || (BUG == 1 && out_valid && !out_ready))
                read_pointer <= read_pointer + 1'b1;
            case ({push, pop})
                2'b10: occupancy <= occupancy + 1'b1;
                2'b01: occupancy <= occupancy - 1'b1;
                default: occupancy <= occupancy;
            endcase
        end
    end
endmodule

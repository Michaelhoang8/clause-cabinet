// SPDX-License-Identifier: MIT
// Specification uses a shifting queue, independently of the DUT's ring pointers.
module contract #(
    parameter integer BUG = 0
) (input wire clk);
    (* anyseq *) reg rst;
    (* anyseq *) reg flush;
    (* anyseq *) reg a_valid;
    (* anyseq *) reg b_valid;
    (* anyseq *) reg [7:0] a_data;
    (* anyseq *) reg [7:0] b_data;
    (* anyseq *) reg out_ready;
    wire a_ready, b_ready, out_valid, selected, push, pop;
    wire [8:0] out_data;
    wire [2:0] occupancy;
    stream_queue #(.BUG(BUG)) dut (.*);

    reg past_valid = 0;
    reg [2:0] expected_count = 0;
    reg [8:0] expected [0:3];
    reg expected_turn = 0;
    reg waiting_a = 0;
    reg waiting_b = 0;
    reg saw_full = 0;
    reg saw_flush = 0;
    reg saw_both = 0;
    wire preferred = b_valid && (!a_valid || expected_turn);
    wire expected_space = expected_count < 4 || (expected_count != 0 && out_ready);
    integer i;

    always @(posedge clk) begin
        past_valid <= 1;
        if (!past_valid) assume(rst);
        // A producer may cancel on reset/flush. Otherwise an unaccepted offer
        // must remain valid with unchanged payload until its handshake.
        if (past_valid && !rst && !flush && !$past(rst) && !$past(flush)) begin
            if ($past(a_valid && !a_ready)) begin
                assume(a_valid);
                assume(a_data == $past(a_data));
            end
            if ($past(b_valid && !b_ready)) begin
                assume(b_valid);
                assume(b_data == $past(b_data));
            end
        end
        if (past_valid) begin
            p_capacity: assert(occupancy <= 4);
            p_count: assert(occupancy == expected_count);
            p_one_accept: assert(!(a_valid && a_ready && b_valid && b_ready));
            p_gating: assert(!(rst || flush) || (!out_valid && !a_ready && !b_ready));
            if (!rst && !flush) begin
                p_admit_a: assert(a_ready == (expected_space && !preferred));
                p_admit_b: assert(b_ready == (expected_space && preferred));
                p_valid: assert(out_valid == (expected_count != 0));
                if (out_valid) p_order: assert(out_data == expected[0]);
                if (a_valid && b_valid && (expected_count < 4 || pop))
                    p_round_robin: assert(selected == expected_turn);
                // Fairness counts accepted competitors, not wall-clock cycles.
                // There is no assumption that the consumer eventually becomes ready.
                if (waiting_a && b_valid && b_ready) p_fair_a: assert(0);
                if (waiting_b && a_valid && a_ready) p_fair_b: assert(0);
            end
            if (!rst && !flush && !$past(rst) && !$past(flush)
                && $past(out_valid && !out_ready)) begin
                p_stable: assert(out_valid && out_data == $past(out_data));
            end
        end

        if (rst || flush) begin
            expected_count <= 0;
            expected_turn <= 0;
            waiting_a <= 0;
            waiting_b <= 0;
        end else begin
            if (pop) begin
                for (i = 0; i < 3; i = i + 1) expected[i] <= expected[i + 1];
            end
            if (push) begin
                expected[expected_count - pop] <= selected ? {1'b1, b_data} : {1'b0, a_data};
                expected_turn <= !selected;
            end
            case ({push, pop})
                2'b10: expected_count <= expected_count + 1'b1;
                2'b01: expected_count <= expected_count - 1'b1;
                default: expected_count <= expected_count;
            endcase
            if (!a_valid || (a_valid && a_ready)) waiting_a <= 0;
            else if (b_valid && b_ready) waiting_a <= 1;
            if (!b_valid || (b_valid && b_ready)) waiting_b <= 0;
            else if (a_valid && a_ready) waiting_b <= 1;
        end
        if (past_valid && !rst && !flush && occupancy == 4) saw_full <= 1;
        if (past_valid && flush && occupancy != 0) saw_flush <= 1;
        if (past_valid && a_valid && b_valid && push) saw_both <= 1;
        c_full_exchange: cover(past_valid && occupancy == 4 && push && pop);
        c_flush_then_reuse: cover(saw_full && saw_flush && !rst && !flush && pop);
        c_contention: cover(saw_both && past_valid && a_valid && b_valid && push && selected);
    end
endmodule

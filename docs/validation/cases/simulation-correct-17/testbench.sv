// SPDX-License-Identifier: MIT
`timescale 1ns/1ns
// File-driven, cycle-accurate simulation. Samples are taken before the active
// edge, after combinational settling; the next row sees that edge's effects.
module testbench;
    parameter integer BUG = 0;
    reg clk = 0;
    reg rst, flush, a_valid, b_valid, out_ready;
    reg [7:0] a_data, b_data;
    wire a_ready, b_ready, out_valid, selected, push, pop;
    wire [8:0] out_data;
    wire [2:0] occupancy;
    stream_queue #(.BUG(BUG)) dut (.*);
    integer input_file, output_file, rc, cycle;
    reg offer_a, offer_b;
    reg [7:0] offer_data_a, offer_data_b;
    reg accepted_a, accepted_b;
    reg [1023:0] stimuli_path, samples_path, vcd_path;
    initial begin
        if (!$value$plusargs("stimuli=%s", stimuli_path)) $fatal(1, "missing stimuli");
        if (!$value$plusargs("samples=%s", samples_path)) $fatal(1, "missing samples");
        if (!$value$plusargs("vcd=%s", vcd_path)) $fatal(1, "missing vcd");
        input_file = $fopen(stimuli_path, "r");
        output_file = $fopen(samples_path, "w");
        if (!input_file || !output_file) $fatal(1, "file open failed");
        $dumpfile(vcd_path);
        $dumpvars(0, testbench);
        $fdisplay(output_file, "cycle,rst,flush,a_valid,a_data,b_valid,b_data,out_ready,a_ready,b_ready,out_valid,out_data,occupancy,selected,push,pop");
        cycle = 0;
        a_valid = 0;
        b_valid = 0;
        a_data = 0;
        b_data = 0;
        accepted_a = 0;
        accepted_b = 0;
        while (!$feof(input_file)) begin
            rc = $fscanf(input_file, "%d %d %d %d %d %d %d\n", rst, flush,
                offer_a, offer_data_a, offer_b, offer_data_b, out_ready);
            if (rc != 7) $fatal(1, "malformed stimulus row");
            if (rst || flush) begin
                a_valid = 0;
                b_valid = 0;
            end else begin
                if (!a_valid || accepted_a) begin
                    a_valid = offer_a;
                    a_data = offer_data_a;
                end
                if (!b_valid || accepted_b) begin
                    b_valid = offer_b;
                    b_data = offer_data_b;
                end
            end
            #4;
            $fdisplay(output_file, "%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d",
                cycle, rst, flush, a_valid, a_data, b_valid, b_data, out_ready,
                a_ready, b_ready, out_valid, out_data, occupancy, selected, push, pop);
            accepted_a = a_valid && a_ready;
            accepted_b = b_valid && b_ready;
            #1;
            clk = 1;
            #5;
            clk = 0;
            cycle = cycle + 1;
        end
        $fclose(input_file);
        $fclose(output_file);
        $finish;
    end
endmodule

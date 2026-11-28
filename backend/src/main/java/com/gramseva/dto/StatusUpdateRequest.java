package com.gramseva.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record StatusUpdateRequest(
    @NotBlank String status,
    @Size(max = 120) String assignedDepartment,
    @Size(max = 1000) String adminRemarks
) {}

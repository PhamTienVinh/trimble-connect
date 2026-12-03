# Kế hoạch làm lại màu giao diện và danh sách cuộn

Ngày 03/12/2026 · Từ bản `1.2.0` lên bản `1.3.0`

## Phiên 1 · Bố cục và hệ màu

- [x] Rà lại ba tab. Xác định các nút ở bản 1.2.0 có màu nền tương tự nhau và các danh sách đang chia trang.
- [x] Dùng xanh dương cho chọn, xanh lá cho xuất Excel, hổ phách cho cô lập hoặc dừng, tím cho thao tác nhãn, xanh ngọc cho quét hoặc cập nhật, đỏ nhạt cho đặt lại.
- [x] Phân biệt tab, tiêu đề nhóm, số lượng, trạng thái chọn và các số liệu Gross/Net bằng màu, chữ và dấu hiệu focus khi dùng bàn phím.

## Phiên 2 · Cuộn toàn bộ danh sách

- [x] Bỏ nút Trang trước và Trang sau ở Đối tượng, Thống kê và Nhãn 3D. Giữ số lượng tổng và vị trí cuộn khi chọn.
- [x] Hiện tất cả kết quả Đối tượng và Nhãn 3D trong cùng danh sách. Giảm công vẽ ngoài màn hình và xử lý thao tác chọn tại danh sách.
- [x] Ở Thống kê, nhóm mở sẽ tự hiện thêm các dòng khi cuộn. Dữ liệu tổng, lệnh chọn và Excel dựa trên đầy đủ kết quả.

## Phiên 3 · Kiểm thử thao tác và phát hành

- [x] Kiểm tra cuộn đến đối tượng thứ 3.136, chọn nhóm, chọn dải bằng Shift và xóa bộ lọc bằng dữ liệu giả lập.
- [x] Kiểm tra ở 360 px và 730 px. Cuộn đủ 244 nhóm thống kê, xem đủ 61 thành viên của một nhóm, dùng phím Tab và chọn đúng dòng cuối trong danh sách 132 nhãn. Đo độ tương phản chữ trên các nút chính.
- [x] Chạy kiểm thử và build gói extension, xác nhận manifest trong gói là `1.3.0`.
- [ ] Nghiệm thu trên dự án thật. Mở extension từ manifest GitHub Pages, đối chiếu tổng số đối tượng, kiểm tra thao tác chọn dòng cuối và đo độ mượt khi cuộn mô hình lớn trong Trimble Connect.
